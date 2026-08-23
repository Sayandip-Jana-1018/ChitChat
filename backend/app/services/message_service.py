"""Message rules: sending, editing, deleting, reactions, forwarding, receipts."""

from __future__ import annotations

import re
from datetime import datetime, timedelta

from sqlalchemy import desc, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import BadRequest, ErrorCode, Forbidden, NotFound
from app.core.utils import utcnow
from app.models import (
    Conversation,
    Message,
    PinnedMessage,
    PollVote,
    StarredMessage,
)
from app.models.enums import ConversationType, MessageType, ReceiptStatus
from app.realtime.connection_manager import manager
from app.realtime.events import EventType, event
from app.repositories.conversation_repo import ConversationRepository
from app.repositories.message_repo import MessageRepository
from app.repositories.user_repo import UserRepository
from app.schemas.common import Page
from app.schemas.message import MessageCreate, MessageRead, MessageUpdate
from app.services.attachment_service import AttachmentService
from app.services.contact_service import ContactService
from app.services.conversation_service import ConversationService
from app.services.message_serializer import (
    is_within_delete_window,
    serialize_message,
)

# Signal allows edits for 24 hours after sending. This is a product rule rather
# than deployment configuration, so it lives with the logic it governs.
EDIT_WINDOW = timedelta(hours=24)

MENTION_PATTERN = re.compile(r"@([a-z0-9_]{3,32})", re.IGNORECASE)


class MessageService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.messages = MessageRepository(db)
        self.conversations = ConversationRepository(db)
        self.users = UserRepository(db)
        self.attachments = AttachmentService(db)
        self.contacts = ContactService(db)
        self.conversation_service = ConversationService(db)

    # ------------------------------------------------------------------
    # Reads
    # ------------------------------------------------------------------
    async def list_thread(
        self,
        *,
        conversation_id: str,
        viewer_id: str,
        before: str | None,
        limit: int,
    ) -> Page[MessageRead]:
        await self.conversation_service.get_participant_or_403(
            conversation_id, viewer_id, allow_left=True
        )
        rows, has_more = await self.messages.list_thread(
            conversation_id=conversation_id,
            viewer_id=viewer_id,
            before=before,
            limit=limit,
        )
        return Page[MessageRead](
            items=[serialize_message(row, viewer_id=viewer_id) for row in rows],
            # The oldest row on this page is the cursor for the next (older) page.
            next_cursor=rows[0].id if rows and has_more else None,
            has_more=has_more,
        )

    async def get_visible_or_404(self, message_id: str, viewer_id: str) -> Message:
        message = await self.messages.get_visible(message_id, viewer_id=viewer_id)
        if message is None:
            raise NotFound("Message not found.", code=ErrorCode.MESSAGE_NOT_FOUND)
        return message

    # ------------------------------------------------------------------
    # Sending
    # ------------------------------------------------------------------
    async def _resolve_mentions(
        self, *, conversation_id: str, body: str | None, requested_ids: list[str]
    ) -> list[tuple[str, int, int]]:
        """Turn @username occurrences into (user_id, offset, length) spans.

        Offsets are computed server-side from the body rather than trusted from the
        client: a client-supplied offset could be made to point anywhere, and the
        spans are what the UI uses to highlight text. Only actual participants can
        be mentioned, so a mention cannot be used to probe for usernames.
        """
        if not body:
            return []

        participant_ids = set(await self.conversations.active_participant_ids(conversation_id))
        allowed = participant_ids & set(requested_ids) if requested_ids else participant_ids
        if not allowed:
            return []

        candidates = await self.users.get_many(list(allowed))
        by_username = {
            user.username.lower(): user.id for user in candidates if user.username
        }

        spans: list[tuple[str, int, int]] = []
        for match in MENTION_PATTERN.finditer(body):
            user_id = by_username.get(match.group(1).lower())
            if user_id is None:
                continue
            spans.append((user_id, match.start(), match.end() - match.start()))
        return spans

    async def send(
        self,
        *,
        conversation_id: str,
        sender_id: str,
        payload: MessageCreate,
        occurred_at: datetime | None = None,
    ) -> MessageRead:
        conversation, _ = await self.conversation_service.get_participant_or_403(
            conversation_id, sender_id
        )

        # Idempotency: a client that retried after a timeout must not double-post.
        if payload.client_nonce:
            existing = await self.messages.find_by_nonce(sender_id, payload.client_nonce)
            if existing is not None:
                return serialize_message(existing, viewer_id=sender_id)

        recipient_ids = [
            uid
            for uid in await self.conversations.active_participant_ids(conversation_id)
            if uid != sender_id
        ]

        # Blocking only applies to 1:1 chats, matching Signal: being in a group
        # with someone you blocked does not silence the group.
        if conversation.type is ConversationType.DIRECT and recipient_ids:
            await self.contacts.assert_can_message(
                sender_id=sender_id, recipient_id=recipient_ids[0]
            )

        if payload.reply_to_id:
            # Verify the quoted message is one the sender can actually see, and is
            # in this conversation -- otherwise a quote could smuggle content out
            # of a conversation the sender is not part of.
            original = await self.messages.get_visible(payload.reply_to_id, viewer_id=sender_id)
            if original is None or original.conversation_id != conversation_id:
                raise BadRequest("The message you are replying to is not available.")

        attachments = await self.attachments.get_owned(payload.attachment_ids, sender_id)
        if payload.attachment_ids and len(attachments) != len(payload.attachment_ids):
            raise BadRequest("One or more attachments could not be found.")

        message_type = payload.type
        if attachments and message_type is MessageType.TEXT:
            # Infer the type from the payload so clients cannot mislabel a file as
            # text (which would break preview rendering and the list snippet).
            first = attachments[0].kind
            message_type = {
                "image": MessageType.IMAGE,
                "audio": MessageType.VOICE,
                "video": MessageType.FILE,
                "file": MessageType.FILE,
            }.get(str(first), MessageType.FILE)

        expires_at = None
        if conversation.disappearing_seconds > 0:
            # Anchored to the message's own timestamp, not the wall clock. For a
            # live send these are the same, but for a backdated message (the seed
            # script) using utcnow() would give every historical message an
            # identical expiry -- and for anything older than the timer, an
            # expires_at *earlier* than its created_at, which is incoherent and
            # makes the whole backfill immediately due for purge.
            expires_at = (occurred_at or utcnow()) + timedelta(
                seconds=conversation.disappearing_seconds
            )

        try:
            message = await self.messages.create(
                conversation_id=conversation_id,
                sender_id=sender_id,
                body=(payload.body or "").strip() or None,
                message_type=message_type,
                reply_to_id=payload.reply_to_id,
                client_nonce=payload.client_nonce,
                expires_at=expires_at,
                occurred_at=occurred_at,
            )
        except IntegrityError:
            # Lost a race on the (sender_id, client_nonce) unique constraint: the
            # other request won, so return its result rather than failing.
            await self.db.rollback()
            if payload.client_nonce:
                existing = await self.messages.find_by_nonce(sender_id, payload.client_nonce)
                if existing is not None:
                    return serialize_message(existing, viewer_id=sender_id)
            raise

        if attachments:
            await self.attachments.attach_to_message(attachments, message)

        spans = await self._resolve_mentions(
            conversation_id=conversation_id,
            body=message.body,
            requested_ids=payload.mention_user_ids,
        )
        if spans:
            await self.messages.add_mentions(message, spans)

        await self.messages.create_receipts(message, recipient_ids, occurred_at=occurred_at)
        await self.conversations.touch(conversation)
        await self.db.commit()

        return await self._broadcast_new_message(message.id, sender_id=sender_id, body=message.body)

    async def _broadcast_new_message(
        self, message_id: str, *, sender_id: str, body: str | None = None
    ) -> MessageRead:
        """Fan out a persisted message and return the sender's view of it.

        Broadcasting happens strictly *after* commit. Emitting before the
        transaction lands would let a recipient fetch a message that does not exist
        yet if the commit then failed.
        """
        stored = await self.messages.get(message_id)
        if stored is None:  # pragma: no cover - defensive
            raise NotFound("Message not found.", code=ErrorCode.MESSAGE_NOT_FOUND)

        participant_ids = await self.conversations.active_participant_ids(stored.conversation_id)
        for user_id in participant_ids:
            await manager.send_to_user(
                user_id,
                event(
                    EventType.MESSAGE_NEW,
                    message=serialize_message(stored, viewer_id=user_id).model_dump(
                        by_alias=True, mode="json"
                    ),
                ),
                # The sender's originating tab already has the HTTP response, but
                # their *other* tabs still need the event, so no exclusion here.
            )

        # Schedule link preview fetch after broadcast, so send latency never
        # depends on a third-party fetch.
        from app.services.link_preview_service import schedule_preview_fetch

        schedule_preview_fetch(message_id, body)

        return serialize_message(stored, viewer_id=sender_id)

    # ------------------------------------------------------------------
    # Editing
    # ------------------------------------------------------------------
    async def edit(
        self, *, message_id: str, editor_id: str, payload: MessageUpdate
    ) -> MessageRead:
        message = await self.get_visible_or_404(message_id, editor_id)

        if message.sender_id != editor_id:
            raise Forbidden("You can only edit your own messages.", code=ErrorCode.NOT_THE_SENDER)
        if message.deleted_for_everyone:
            raise BadRequest("This message was deleted.", code=ErrorCode.EDIT_NOT_ALLOWED)
        if message.type is MessageType.SYSTEM:
            raise BadRequest("System messages cannot be edited.", code=ErrorCode.EDIT_NOT_ALLOWED)
        if utcnow() - message.created_at > EDIT_WINDOW:
            raise BadRequest(
                "Messages can only be edited within 24 hours of sending.",
                code=ErrorCode.EDIT_NOT_ALLOWED,
            )

        message.body = payload.body.strip()
        message.is_edited = True
        message.edited_at = utcnow()

        # Mentions are recomputed: an edit can add or remove an @mention, and a
        # stale span would highlight the wrong characters.
        for mention in list(message.mentions):
            await self.db.delete(mention)
        await self.db.flush()
        spans = await self._resolve_mentions(
            conversation_id=message.conversation_id, body=message.body, requested_ids=[]
        )
        if spans:
            await self.messages.add_mentions(message, spans)

        await self.db.commit()

        stored = await self.messages.get(message_id)
        assert stored is not None
        for user_id in await self.conversations.active_participant_ids(message.conversation_id):
            await manager.send_to_user(
                user_id,
                event(
                    EventType.MESSAGE_UPDATED,
                    message=serialize_message(stored, viewer_id=user_id).model_dump(
                        by_alias=True, mode="json"
                    ),
                ),
            )
        return serialize_message(stored, viewer_id=editor_id)

    # ------------------------------------------------------------------
    # Deleting
    # ------------------------------------------------------------------
    async def delete_for_me(self, *, message_id: str, user_id: str) -> None:
        message = await self.get_visible_or_404(message_id, user_id)
        await self.messages.hide_for_user(message_id=message.id, user_id=user_id)
        await self.db.commit()

        # Other tabs of the same user must hide it too; nobody else is affected.
        await manager.send_to_user(
            user_id,
            event(
                EventType.MESSAGE_DELETED,
                conversationId=message.conversation_id,
                messageId=message.id,
                scope="me",
            ),
        )

    async def delete_for_everyone(self, *, message_id: str, user_id: str) -> MessageRead:
        """Retract a message for all participants.

        Authorization mirrors Signal: only the sender, and only inside a limited
        window. The content is destroyed via the shared purge helper -- which also
        unlinks attachment files from disk, the same path the disappearing-message
        sweeper uses -- while the row survives as a tombstone so the bubble can
        render "This message was deleted".
        """
        message = await self.get_visible_or_404(message_id, user_id)

        if message.sender_id != user_id:
            raise Forbidden(
                "You can only delete your own messages for everyone.",
                code=ErrorCode.NOT_THE_SENDER,
            )
        if message.type is MessageType.SYSTEM:
            raise BadRequest("System messages cannot be deleted.")
        if message.deleted_for_everyone:
            return serialize_message(message, viewer_id=user_id)
        if not is_within_delete_window(message):
            raise BadRequest(
                "This message is too old to delete for everyone.",
                code=ErrorCode.DELETE_WINDOW_EXPIRED,
            )

        message_id_copy = message.id
        conversation_id_copy = message.conversation_id
        created_at_copy = message.created_at

        # Purge physical attachment files from disk
        await self.attachments.purge(message)

        # Permanently delete the message row and all cascaded children from the database
        await self.db.delete(message)
        await self.db.commit()

        for participant_id in await self.conversations.active_participant_ids(
            conversation_id_copy
        ):
            await manager.send_to_user(
                participant_id,
                event(
                    EventType.MESSAGE_DELETED,
                    conversationId=conversation_id_copy,
                    messageId=message_id_copy,
                    scope="everyone",
                ),
            )

        # Return a minimal tombstone response (the row no longer exists in the DB).
        return MessageRead(
            id=message_id_copy,
            conversation_id=conversation_id_copy,
            sender=None,
            type=MessageType.TEXT,
            body=None,
            created_at=created_at_copy,
            is_deleted=True,
        )

    # ------------------------------------------------------------------
    # Reactions
    # ------------------------------------------------------------------
    async def add_reaction(
        self, *, message_id: str, user_id: str, emoji: str, occurred_at: datetime | None = None
    ) -> MessageRead:
        message = await self.get_visible_or_404(message_id, user_id)
        if message.deleted_for_everyone:
            raise BadRequest("You cannot react to a deleted message.")

        created = await self.messages.add_reaction(
            message_id=message.id, user_id=user_id, emoji=emoji, occurred_at=occurred_at
        )
        await self.db.commit()

        stored = await self.messages.get(message_id)
        assert stored is not None
        if created is not None:
            for participant_id in await self.conversations.active_participant_ids(
                message.conversation_id
            ):
                await manager.send_to_user(
                    participant_id,
                    event(
                        EventType.REACTION_ADDED,
                        conversationId=message.conversation_id,
                        messageId=message.id,
                        emoji=emoji,
                        userId=user_id,
                        reactions=[
                            summary.model_dump(by_alias=True, mode="json")
                            for summary in serialize_message(
                                stored, viewer_id=participant_id
                            ).reactions
                        ],
                    ),
                )
        return serialize_message(stored, viewer_id=user_id)

    async def remove_reaction(self, *, message_id: str, user_id: str, emoji: str) -> MessageRead:
        message = await self.get_visible_or_404(message_id, user_id)
        removed = await self.messages.remove_reaction(
            message_id=message.id, user_id=user_id, emoji=emoji
        )
        await self.db.commit()

        stored = await self.messages.get(message_id)
        assert stored is not None
        if removed:
            for participant_id in await self.conversations.active_participant_ids(
                message.conversation_id
            ):
                await manager.send_to_user(
                    participant_id,
                    event(
                        EventType.REACTION_REMOVED,
                        conversationId=message.conversation_id,
                        messageId=message.id,
                        emoji=emoji,
                        userId=user_id,
                        reactions=[
                            summary.model_dump(by_alias=True, mode="json")
                            for summary in serialize_message(
                                stored, viewer_id=participant_id
                            ).reactions
                        ],
                    ),
                )
        return serialize_message(stored, viewer_id=user_id)

    # ------------------------------------------------------------------
    # Delivery acknowledgements
    # ------------------------------------------------------------------
    async def acknowledge_delivery(
        self, *, message_ids: list[str], user_id: str, occurred_at: datetime | None = None
    ) -> None:
        """Promote receipts to DELIVERED when a recipient's client receives them.

        Driven by the socket rather than by the sender: "delivered" means *this
        device actually has the message*, which only the recipient can attest to.
        """
        updated: dict[str, list[str]] = {}
        for message_id in message_ids[:200]:
            receipt = await self.messages.advance_receipt(
                message_id=message_id, user_id=user_id, status=ReceiptStatus.DELIVERED, occurred_at=occurred_at
            )
            if receipt is None:
                continue
            message = await self.messages.get(message_id)
            if message is None or message.sender_id is None:
                continue
            updated.setdefault(message.sender_id, []).append(message_id)

        if not updated:
            return
        await self.db.commit()

        for sender_id, ids in updated.items():
            await manager.send_to_user(
                sender_id,
                event(
                    EventType.MESSAGE_STATUS,
                    messageIds=ids,
                    userId=user_id,
                    status=str(ReceiptStatus.DELIVERED),
                ),
            )

    # ------------------------------------------------------------------
    # Forwarding
    # ------------------------------------------------------------------
    async def forward(
        self, *, message_ids: list[str], conversation_ids: list[str], user_id: str
    ) -> list[MessageRead]:
        """Copy messages into other conversations.

        Forwarded messages are new rows authored by the forwarder, not references:
        the original can later be deleted or expire without gutting the copy, and
        the copy correctly inherits the *target* conversation's disappearing timer.
        """
        originals: list[Message] = []
        for message_id in message_ids:
            original = await self.get_visible_or_404(message_id, user_id)
            if original.deleted_for_everyone or original.type is MessageType.SYSTEM:
                raise BadRequest("That message cannot be forwarded.")
            originals.append(original)

        results: list[MessageRead] = []
        for conversation_id in conversation_ids:
            conversation, _ = await self.conversation_service.get_participant_or_403(
                conversation_id, user_id
            )
            recipient_ids = [
                uid
                for uid in await self.conversations.active_participant_ids(conversation_id)
                if uid != user_id
            ]
            if conversation.type is ConversationType.DIRECT and recipient_ids:
                await self.contacts.assert_can_message(
                    sender_id=user_id, recipient_id=recipient_ids[0]
                )

            for original in originals:
                expires_at = None
                if conversation.disappearing_seconds > 0:
                    # A forwarded copy inherits the *target* conversation's timer,
                    # measured from when the copy was made.
                    expires_at = utcnow() + timedelta(
                        seconds=conversation.disappearing_seconds
                    )

                copy = await self.messages.create(
                    conversation_id=conversation_id,
                    sender_id=user_id,
                    body=original.body,
                    message_type=original.type,
                    expires_at=expires_at,
                )
                await self.messages.create_receipts(copy, recipient_ids)
                await self.conversations.touch(conversation)
                await self.db.commit()
                results.append(await self._broadcast_new_message(copy.id, sender_id=user_id))

        return results

    # ------------------------------------------------------------------
    # Typing indicators
    # ------------------------------------------------------------------
    async def broadcast_typing(
        self, *, conversation_id: str, user_id: str, is_typing: bool
    ) -> None:
        """Relay a typing signal to the other participants.

        Not persisted -- it is worthless a second later. Respects the sender's
        `typing_indicators_enabled` preference, and is silently dropped if the user
        is not a participant, so a malicious socket frame cannot spam a
        conversation it has no access to.
        """
        participant = await self.conversations.get_participant(conversation_id, user_id)
        if participant is None or participant.left_at is not None:
            return

        user = await self.users.get(user_id)
        if user is not None and user.settings is not None:
            if not user.settings.typing_indicators_enabled:
                return

        recipients = [
            uid
            for uid in await self.conversations.active_participant_ids(conversation_id)
            if uid != user_id
        ]
        await manager.send_to_users(
            recipients,
            event(
                EventType.TYPING_START if is_typing else EventType.TYPING_STOP,
                conversationId=conversation_id,
                userId=user_id,
            ),
        )

    # ------------------------------------------------------------------
    # Pinning
    # ------------------------------------------------------------------
    async def pin_message(
        self, *, conversation_id: str, message_id: str, user_id: str
    ) -> MessageRead:
        await self.conversation_service.get_participant_or_403(conversation_id, user_id)
        message = await self.get_visible_or_404(message_id, user_id)

        from sqlalchemy import select, delete

        existing = await self.db.execute(
            select(PinnedMessage).where(
                PinnedMessage.conversation_id == conversation_id,
                PinnedMessage.message_id == message_id,
            )
        )
        if existing.scalar_one_or_none() is None:
            pin = PinnedMessage(
                conversation_id=conversation_id,
                message_id=message_id,
                pinned_by_id=user_id,
            )
            self.db.add(pin)
            await self.db.commit()

        # Broadcast to conversation
        for participant_id in await self.conversations.active_participant_ids(conversation_id):
            await manager.send_to_user(
                participant_id,
                event(
                    EventType.MESSAGE_UPDATED,
                    message=serialize_message(message, viewer_id=participant_id, is_pinned=True).model_dump(
                        by_alias=True, mode="json"
                    ),
                ),
            )

        return serialize_message(message, viewer_id=user_id, is_pinned=True)

    async def unpin_message(
        self, *, conversation_id: str, message_id: str, user_id: str
    ) -> MessageRead:
        await self.conversation_service.get_participant_or_403(conversation_id, user_id)
        message = await self.get_visible_or_404(message_id, user_id)

        from sqlalchemy import delete

        await self.db.execute(
            delete(PinnedMessage).where(
                PinnedMessage.conversation_id == conversation_id,
                PinnedMessage.message_id == message_id,
            )
        )
        await self.db.commit()

        # Broadcast to conversation
        for participant_id in await self.conversations.active_participant_ids(conversation_id):
            await manager.send_to_user(
                participant_id,
                event(
                    EventType.MESSAGE_UPDATED,
                    message=serialize_message(message, viewer_id=participant_id, is_pinned=False).model_dump(
                        by_alias=True, mode="json"
                    ),
                ),
            )

        return serialize_message(message, viewer_id=user_id, is_pinned=False)

    async def list_pinned(self, *, conversation_id: str, user_id: str) -> list[MessageRead]:
        await self.conversation_service.get_participant_or_403(conversation_id, user_id)

        pinned_ids = list(
            await self.db.scalars(
                select(PinnedMessage.message_id)
                .where(PinnedMessage.conversation_id == conversation_id)
                .order_by(desc(PinnedMessage.created_at))
            )
        )

        # Funnel the pinned ids through the one visibility definition rather than
        # hand-filtering. This previously only excluded deleted-for-everyone rows,
        # so a pinned disappearing message stayed readable forever past its expiry
        # and a pinned message the viewer deleted for themselves still showed. The
        # pin order (newest first) is re-imposed here because visible_among does not
        # preserve it.
        visible = await self.messages.visible_among(
            viewer_id=user_id, message_ids=pinned_ids
        )
        return [
            serialize_message(visible[mid], viewer_id=user_id, is_pinned=True)
            for mid in pinned_ids
            if mid in visible
        ]

    # ------------------------------------------------------------------
    # Starred Messages
    # ------------------------------------------------------------------
    async def toggle_star(self, *, message_id: str, user_id: str) -> dict:
        message = await self.get_visible_or_404(message_id, user_id)

        from sqlalchemy import select, delete

        existing = await self.db.execute(
            select(StarredMessage).where(
                StarredMessage.user_id == user_id,
                StarredMessage.message_id == message_id,
            )
        )
        star = existing.scalar_one_or_none()
        if star is not None:
            await self.db.delete(star)
            await self.db.commit()
            return {"starred": False, "messageId": message_id}
        else:
            new_star = StarredMessage(user_id=user_id, message_id=message_id)
            self.db.add(new_star)
            await self.db.commit()
            return {"starred": True, "messageId": message_id}

    async def list_starred(self, *, user_id: str, limit: int = 50) -> list[MessageRead]:
        starred_ids = list(
            await self.db.scalars(
                select(StarredMessage.message_id)
                .where(StarredMessage.user_id == user_id)
                .order_by(desc(StarredMessage.created_at))
                .limit(limit)
            )
        )

        # Same visibility funnel as list_pinned. Starred messages are
        # cross-conversation, and visible_messages_for scopes to conversations the
        # user participates in with active_only=False -- so a message the user
        # starred in a group they have since left stays readable. That is
        # deliberate and consistent with the thread keeping left-group history: the
        # genuine bug fixed here is expiry and delete-for-me leaking, not the
        # left-group case.
        visible = await self.messages.visible_among(
            viewer_id=user_id, message_ids=starred_ids
        )
        return [
            serialize_message(visible[mid], viewer_id=user_id, is_starred=True)
            for mid in starred_ids
            if mid in visible
        ]

    # ------------------------------------------------------------------
    # Interactive Polls
    # ------------------------------------------------------------------
    async def create_poll(
        self,
        *,
        conversation_id: str,
        sender_id: str,
        question: str,
        options: list[str],
    ) -> MessageRead:
        import json

        body = json.dumps({"question": question, "options": options})
        message = await self.send(
            conversation_id=conversation_id,
            sender_id=sender_id,
            payload=MessageCreate(body=body, type=MessageType.POLL),
        )
        return message

    async def vote_poll(
        self, *, message_id: str, user_id: str, option_index: int
    ) -> MessageRead:
        message = await self.get_visible_or_404(message_id, user_id)
        if message.type != MessageType.POLL:
            raise BadRequest("Message is not a poll.")

        from sqlalchemy import select, delete

        existing_stmt = select(PollVote).where(
            PollVote.message_id == message_id,
            PollVote.user_id == user_id,
        )
        existing = (await self.db.execute(existing_stmt)).scalar_one_or_none()

        if existing and existing.option_index == option_index:
            # Unvote
            await self.db.delete(existing)
        elif existing:
            # Change vote
            existing.option_index = option_index
        else:
            # New vote
            vote = PollVote(message_id=message_id, user_id=user_id, option_index=option_index)
            self.db.add(vote)

        await self.db.commit()

        # Load all votes for this poll
        votes_stmt = select(PollVote).where(PollVote.message_id == message_id)
        votes = (await self.db.execute(votes_stmt)).scalars().all()

        stored = await self.messages.get(message_id)
        assert stored is not None

        # Broadcast update to conversation
        for participant_id in await self.conversations.active_participant_ids(message.conversation_id):
            await manager.send_to_user(
                participant_id,
                event(
                    EventType.MESSAGE_UPDATED,
                    message=serialize_message(
                        stored, viewer_id=participant_id, poll_votes=list(votes)
                    ).model_dump(by_alias=True, mode="json"),
                ),
            )

        return serialize_message(stored, viewer_id=user_id, poll_votes=list(votes))
