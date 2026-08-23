"""Conversation rules: creation, listing, per-viewer state, read pointers."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import BadRequest, ErrorCode, Forbidden, NotFound
from app.core.utils import utcnow
from app.models import Conversation, ConversationParticipant, Message, User
from app.models.enums import ConversationType, ParticipantRole, ReceiptStatus
from app.realtime.connection_manager import manager
from app.realtime.events import EventType, event
from app.repositories.contact_repo import ContactRepository
from app.repositories.conversation_repo import ConversationRepository
from app.repositories.message_repo import MessageRepository
from app.repositories.user_repo import UserRepository
from app.schemas.conversation import (
    ConversationFilter,
    ConversationRead,
    ConversationStateUpdate,
    ConversationUpdate,
    ParticipantRead,
)
from app.services.message_serializer import serialize_message
from app.services.serializers import serialize_user


class ConversationService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.conversations = ConversationRepository(db)
        self.messages = MessageRepository(db)
        self.users = UserRepository(db)
        self.contacts = ContactRepository(db)

    # ------------------------------------------------------------------
    # Authorization
    # ------------------------------------------------------------------
    async def get_participant_or_403(
        self, conversation_id: str, user_id: str, *, allow_left: bool = False
    ) -> tuple[Conversation, ConversationParticipant]:
        """The gate every conversation-scoped operation goes through.

        Returns 404 (not 403) for a conversation the user has no row in at all:
        telling a stranger "this exists but you cannot see it" leaks the existence
        of other people's conversations. A user who *left* gets 403 with a distinct
        code, because for them the conversation demonstrably does exist.
        """
        conversation = await self.conversations.get(conversation_id)
        if conversation is None:
            raise NotFound("Conversation not found.", code=ErrorCode.CONVERSATION_NOT_FOUND)

        participant = await self.conversations.get_participant(conversation_id, user_id)
        if participant is None:
            raise NotFound("Conversation not found.", code=ErrorCode.CONVERSATION_NOT_FOUND)
        if participant.left_at is not None and not allow_left:
            raise Forbidden(
                "You are no longer a participant in this conversation.",
                code=ErrorCode.NOT_A_PARTICIPANT,
            )
        return conversation, participant

    async def require_admin(
        self, conversation_id: str, user_id: str
    ) -> tuple[Conversation, ConversationParticipant]:
        conversation, participant = await self.get_participant_or_403(conversation_id, user_id)
        if conversation.type is not ConversationType.GROUP:
            raise BadRequest("This action only applies to groups.")
        if participant.role is not ParticipantRole.ADMIN:
            raise Forbidden(
                "Only group admins can do that.", code=ErrorCode.NOT_AN_ADMIN
            )
        return conversation, participant

    # ------------------------------------------------------------------
    # Serialization
    # ------------------------------------------------------------------
    async def serialize(
        self,
        conversation: Conversation,
        *,
        viewer_id: str,
        include_last_message: bool = True,
        unread_map: dict[str, int] | None = None,
        mention_map: dict[str, int] | None = None,
        preview_map: dict[str, Message] | None = None,
    ) -> ConversationRead:
        # Participants are already eager-loaded (`_with_relations`), and this method
        # iterates them below regardless, so the viewer's own row is found in memory
        # rather than with a separate SELECT per conversation.
        participant = next(
            (p for p in conversation.participants if p.user_id == viewer_id), None
        )
        active = [p for p in conversation.participants if p.left_at is None]

        counterpart: User | None = None
        if conversation.type is ConversationType.DIRECT:
            counterpart = next(
                (p.user for p in conversation.participants if p.user_id != viewer_id), None
            )

        last_message = None
        if include_last_message:
            # From the batch map on the list path; a per-row lookup otherwise.
            if preview_map is not None:
                found = preview_map.get(conversation.id)
            else:
                found = await self.messages.latest_visible(
                    conversation_id=conversation.id, viewer_id=viewer_id
                )
            if found is not None:
                last_message = serialize_message(found, viewer_id=viewer_id)

        return ConversationRead(
            id=conversation.id,
            type=conversation.type,
            # A direct chat has no stored title; it is displayed as the other
            # person's name, resolved here so the client never special-cases it.
            title=conversation.title
            or (counterpart.display_name if counterpart else None),
            avatar_url=conversation.avatar_url
            or (counterpart.avatar_url if counterpart else None),
            created_at=conversation.created_at,
            last_activity_at=conversation.last_activity_at,
            disappearing_seconds=conversation.disappearing_seconds,
            counterpart=serialize_user(counterpart, viewer_id=viewer_id) if counterpart else None,
            participants=[
                ParticipantRead(
                    user=serialize_user(p.user, viewer_id=viewer_id),
                    role=p.role,
                    joined_at=p.joined_at,
                    left_at=p.left_at,
                )
                for p in conversation.participants
                if p.user is not None
            ],
            participant_count=len(active),
            my_role=participant.role if participant else ParticipantRole.MEMBER,
            # When a batch map is supplied (the conversation list), read the count
            # from it -- a missing key means zero unread. Single-conversation
            # callers pass no map and fall back to the per-row query.
            unread_count=(
                unread_map.get(conversation.id, 0)
                if unread_map is not None
                else (await self.conversations.unread_count(participant) if participant else 0)
            ),
            mention_count=(
                mention_map.get(conversation.id, 0)
                if mention_map is not None
                else (await self.conversations.mention_count(participant) if participant else 0)
            ),
            is_pinned=participant.is_pinned if participant else False,
            is_muted=participant.is_muted if participant else False,
            muted_until=participant.muted_until if participant else None,
            is_archived=participant.is_archived if participant else False,
            draft_text=participant.draft_text if participant else None,
            last_read_message_id=participant.last_read_message_id if participant else None,
            last_message=last_message,
        )

    # ------------------------------------------------------------------
    # Reads
    # ------------------------------------------------------------------
    async def list_for_user(
        self, user_id: str, *, conversation_filter: ConversationFilter
    ) -> list[ConversationRead]:
        rows = await self.conversations.list_for_user(
            user_id, conversation_filter=conversation_filter
        )
        # Whole-list aggregates instead of per-row queries: two grouped COUNTs for
        # unread/mentions, and one batched lookup for the last-message previews.
        unread_map = await self.conversations.unread_counts_for_user(user_id)
        mention_map = await self.conversations.mention_counts_for_user(user_id)
        preview_map = await self.messages.latest_visible_map(
            conversation_ids=[row.id for row in rows], viewer_id=user_id
        )
        return [
            await self.serialize(
                row,
                viewer_id=user_id,
                unread_map=unread_map,
                mention_map=mention_map,
                preview_map=preview_map,
            )
            for row in rows
        ]

    async def get_for_user(self, conversation_id: str, user_id: str) -> ConversationRead:
        conversation, _ = await self.get_participant_or_403(
            conversation_id, user_id, allow_left=True
        )
        return await self.serialize(conversation, viewer_id=user_id)

    # ------------------------------------------------------------------
    # Creation
    # ------------------------------------------------------------------
    async def create_direct(self, *, viewer_id: str, other_user_id: str, occurred_at: datetime | None = None) -> ConversationRead:
        """Get-or-create the 1:1 conversation with another user.

        Idempotent: tapping "message" twice returns the same conversation. The
        UNIQUE constraint on `direct_key` is the backstop for two requests racing,
        which is why the IntegrityError path re-reads instead of failing.
        """
        if other_user_id == viewer_id:
            raise BadRequest("You cannot start a conversation with yourself.")

        other = await self.users.get(other_user_id)
        if other is None:
            raise NotFound("No such user.", code=ErrorCode.USER_NOT_FOUND)

        existing = await self.conversations.find_direct(viewer_id, other_user_id)
        if existing is not None:
            return await self.serialize(existing, viewer_id=viewer_id)

        try:
            conversation = await self.conversations.create_direct(viewer_id, other_user_id, occurred_at=occurred_at)
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            existing = await self.conversations.find_direct(viewer_id, other_user_id)
            if existing is None:
                raise
            return await self.serialize(existing, viewer_id=viewer_id)

        conversation = await self.conversations.get(conversation.id)
        assert conversation is not None
        payload = await self.serialize(conversation, viewer_id=other_user_id)
        await manager.send_to_user(
            other_user_id,
            event(EventType.CONVERSATION_CREATED, conversation=payload.model_dump(by_alias=True, mode="json")),
        )
        return await self.serialize(conversation, viewer_id=viewer_id)

    # ------------------------------------------------------------------
    # Per-viewer state
    # ------------------------------------------------------------------
    async def update_state(
        self, *, conversation_id: str, user_id: str, payload: ConversationStateUpdate
    ) -> ConversationRead:
        conversation, participant = await self.get_participant_or_403(conversation_id, user_id)

        data = payload.model_dump(exclude_unset=True)
        for field in ("is_pinned", "is_archived", "muted_until"):
            if field in data:
                setattr(participant, field, data[field])
        if "is_muted" in data:
            participant.is_muted = data["is_muted"]
            if not data["is_muted"]:
                participant.muted_until = None
        await self.db.commit()

        result = await self.serialize(conversation, viewer_id=user_id)
        # Only the acting user's other tabs care about this: pin/mute/archive is
        # private state, not visible to other participants.
        await manager.send_to_user(
            user_id,
            event(
                EventType.CONVERSATION_STATE,
                conversation=result.model_dump(by_alias=True, mode="json"),
            ),
        )
        return result

    async def save_draft(
        self, *, conversation_id: str, user_id: str, text: str | None
    ) -> None:
        _, participant = await self.get_participant_or_403(conversation_id, user_id)
        participant.draft_text = text or None
        participant.draft_updated_at = utcnow() if text else None
        await self.db.commit()

    async def mark_read(
        self, *, conversation_id: str, user_id: str, up_to_message_id: str | None = None, occurred_at: datetime | None = None
    ) -> ConversationRead:
        """Advance the read pointer and emit read receipts.

        Privacy: when `read_receipts_enabled` is off we still move the pointer
        (otherwise the user's own unread badge would never clear) but we do not
        promote receipts to READ or notify the sender. That asymmetry is the whole
        point of the setting -- and it is enforced here, server-side, rather than by
        the client choosing not to send an event.
        """
        conversation, participant = await self.get_participant_or_403(conversation_id, user_id)

        target_id = up_to_message_id
        if target_id is None:
            latest = await self.messages.latest_visible(
                conversation_id=conversation_id, viewer_id=user_id
            )
            target_id = latest.id if latest else None

        if target_id is not None and (
            participant.last_read_message_id is None
            or target_id > participant.last_read_message_id
        ):
            participant.last_read_message_id = target_id
            participant.last_read_at = occurred_at or utcnow()

        user = await self.users.get(user_id)
        send_receipts = user is None or user.settings is None or user.settings.read_receipts_enabled

        updated_message_ids: list[str] = []
        if target_id is not None and send_receipts:
            candidate_ids = await self.messages.unread_message_ids_up_to(
                conversation_id=conversation_id,
                user_id=user_id,
                up_to_message_id=target_id,
            )
            for message_id in candidate_ids:
                receipt = await self.messages.advance_receipt(
                    message_id=message_id, user_id=user_id, status=ReceiptStatus.READ, occurred_at=occurred_at
                )
                if receipt is not None:
                    updated_message_ids.append(message_id)

        await self.db.commit()

        if updated_message_ids:
            await manager.send_to_users(
                await self.conversations.active_participant_ids(conversation_id),
                event(
                    EventType.MESSAGE_STATUS,
                    conversationId=conversation_id,
                    messageIds=updated_message_ids,
                    userId=user_id,
                    status=str(ReceiptStatus.READ),
                ),
                exclude_user_id=user_id,
            )

        # The reader's own tabs need the cleared badge.
        result = await self.serialize(conversation, viewer_id=user_id)
        await manager.send_to_user(
            user_id,
            event(
                EventType.CONVERSATION_READ,
                conversationId=conversation_id,
                lastReadMessageId=participant.last_read_message_id,
                unreadCount=result.unread_count,
            ),
        )
        return result

    # ------------------------------------------------------------------
    # Metadata
    # ------------------------------------------------------------------
    async def update_metadata(
        self, *, conversation_id: str, user_id: str, payload: ConversationUpdate
    ) -> ConversationRead:
        """Rename/re-avatar a group, or change the disappearing timer.

        Group metadata is admin-only. The disappearing timer is intentionally
        *not*: in Signal any participant of a chat can change it, including in a
        1:1 where there are no admins at all.
        """
        data = payload.model_dump(exclude_unset=True)
        wants_metadata = "title" in data or "avatar_url" in data

        if wants_metadata:
            conversation, _ = await self.require_admin(conversation_id, user_id)
        else:
            conversation, _ = await self.get_participant_or_403(conversation_id, user_id)

        from app.services.group_service import GroupService

        group_service = GroupService(self.db)

        if "title" in data and data["title"] != conversation.title:
            conversation.title = data["title"]
            await group_service.record_system_event_rename(conversation, actor_id=user_id)
        if "avatar_url" in data:
            conversation.avatar_url = data["avatar_url"]
        if "disappearing_seconds" in data and (
            data["disappearing_seconds"] != conversation.disappearing_seconds
        ):
            conversation.disappearing_seconds = data["disappearing_seconds"]
            await group_service.record_system_event_disappearing(
                conversation, actor_id=user_id, seconds=data["disappearing_seconds"]
            )

        await self.conversations.touch(conversation)
        await self.db.commit()

        refreshed = await self.conversations.get(conversation_id)
        assert refreshed is not None
        for participant_id in await self.conversations.active_participant_ids(conversation_id):
            payload_for_user = await self.serialize(refreshed, viewer_id=participant_id)
            await manager.send_to_user(
                participant_id,
                event(
                    EventType.CONVERSATION_UPDATED,
                    conversation=payload_for_user.model_dump(by_alias=True, mode="json"),
                ),
            )
        return await self.serialize(refreshed, viewer_id=user_id)

    async def delete_for_user(self, *, conversation_id: str, user_id: str) -> None:
        """Delete or leave a conversation for the calling user."""
        conversation, participant = await self.get_participant_or_403(conversation_id, user_id)
        if conversation.type is ConversationType.GROUP:
            from app.services.group_service import GroupService
            await GroupService(self.db).leave(conversation_id=conversation_id, user_id=user_id)
        else:
            participant.left_at = utcnow()
            participant.is_archived = True
            await self.db.commit()
