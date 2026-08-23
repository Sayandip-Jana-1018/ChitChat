"""Data access for messages, receipts and reactions."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Select, and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.utils import utcnow
from app.models import (
    Message,
    MessageDeletion,
    MessageMention,
    MessageReaction,
    MessageReceipt,
    User,
)
from app.models.enums import RECEIPT_RANK, MessageType, ReceiptStatus, SystemEvent
from app.repositories.visibility import visible_messages_for


class MessageRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    # ------------------------------------------------------------------
    # Eager loading
    # ------------------------------------------------------------------
    def _with_relations(self, statement: Select) -> Select:
        """Load everything the serialiser touches, in one round trip.

        Without this, serialising a page of 50 messages would fire hundreds of
        lazy-load queries (the N+1 problem) -- and in async SQLAlchemy a lazy load
        outside a greenlet context is not merely slow, it raises.
        """
        return statement.options(
            selectinload(Message.sender).selectinload(User.settings),
            selectinload(Message.attachments),
            selectinload(Message.link_previews),
            selectinload(Message.mentions),
            selectinload(Message.reactions).selectinload(MessageReaction.user).selectinload(User.settings),
            selectinload(Message.receipts),
            selectinload(Message.reply_to).selectinload(Message.sender),
            selectinload(Message.reply_to).selectinload(Message.attachments),
        )

    # ------------------------------------------------------------------
    # Reads
    # ------------------------------------------------------------------
    async def get(self, message_id: str) -> Message | None:
        """Load a message with everything the serialiser needs.

        `populate_existing` forces the eager loads to overwrite whatever is already
        in the identity map. Services call this immediately after committing a
        reaction or an edit, and without it they would re-serialise the pre-change
        collections (a reaction that "does not appear until refresh").
        """
        return await self.db.scalar(
            self._with_relations(
                select(Message).where(Message.id == message_id)
            ).execution_options(populate_existing=True)
        )

    async def get_visible(self, message_id: str, *, viewer_id: str) -> Message | None:
        statement = visible_messages_for(viewer_id).where(Message.id == message_id)
        return await self.db.scalar(self._with_relations(statement))

    async def visible_among(
        self, *, viewer_id: str, message_ids: list[str]
    ) -> dict[str, Message]:
        """The subset of `message_ids` the viewer may actually see, keyed by id.

        Cross-cutting read paths -- pinned, starred -- already know *which*
        messages they want to show, but they must still funnel them through the one
        visibility definition or they leak: a pinned disappearing message would
        stay readable past its expiry, and a starred message the viewer deleted for
        themselves would reappear. Composing `visible_messages_for` here means those
        paths inherit expiry, delete-for-me and participation scoping for free,
        exactly as the thread and search do.

        Tombstones are excluded (`include_tombstones=False`): a pinned or starred
        message that was later deleted for everyone should drop out of the list, not
        surface as an empty "this message was deleted" entry with no thread context.
        Returned as a dict so callers can re-impose their own ordering (pin/star
        recency) without depending on SQL order.
        """
        if not message_ids:
            return {}
        statement = visible_messages_for(viewer_id, include_tombstones=False).where(
            Message.id.in_(message_ids)
        )
        rows = await self.db.scalars(self._with_relations(statement))
        return {message.id: message for message in rows}

    async def find_by_nonce(self, sender_id: str, client_nonce: str) -> Message | None:
        """Used to make sends idempotent when a client retries after a timeout."""
        return await self.db.scalar(
            self._with_relations(
                select(Message).where(
                    Message.sender_id == sender_id, Message.client_nonce == client_nonce
                )
            )
        )

    async def list_thread(
        self,
        *,
        conversation_id: str,
        viewer_id: str,
        before: str | None = None,
        limit: int = 40,
    ) -> tuple[list[Message], bool]:
        """One page of a thread, newest-first, via keyset pagination.

        Keyset (`id < cursor`) rather than OFFSET: offsets get slower as you scroll
        back and, worse, skip or duplicate rows when new messages arrive mid-scroll.
        Returns (messages oldest-first for rendering, has_more).
        """
        statement = visible_messages_for(viewer_id, conversation_id=conversation_id)
        if before:
            statement = statement.where(Message.id < before)

        # Fetch one extra row to detect another page without a second COUNT query.
        statement = statement.order_by(Message.id.desc()).limit(limit + 1)
        rows = list(await self.db.scalars(self._with_relations(statement)))

        has_more = len(rows) > limit
        page = rows[:limit]
        page.reverse()  # chronological for the UI
        return page, has_more

    async def latest_visible(self, *, conversation_id: str, viewer_id: str) -> Message | None:
        """The conversation-list preview message, using the shared visibility rules."""
        statement = (
            visible_messages_for(
                viewer_id, include_tombstones=False, conversation_id=conversation_id
            )
            .order_by(Message.id.desc())
            .limit(1)
        )
        return await self.db.scalar(self._with_relations(statement))

    async def latest_visible_map(
        self, *, conversation_ids: list[str], viewer_id: str
    ) -> dict[str, Message]:
        """The latest visible message for each of several conversations, in ~2 queries.

        The conversation list needs a one-line preview per row. Calling
        `latest_visible()` once per conversation cost a visible-message lookup plus
        its seven eager-load queries for every row -- the dominant N+1 on the home
        screen (a 16-row inbox was ~150 statements).

        The newest visible id per conversation is found in one grouped aggregate --
        ULIDs sort chronologically, so MAX(id) over the visible set is the newest
        message -- and those messages are then loaded together, with relations, in a
        single batch. The cost no longer grows with the number of conversations.

        Visibility is still `visible_messages_for`, so a preview can never surface a
        message the list owner could not open in the thread.
        """
        if not conversation_ids:
            return {}

        id_statement = (
            visible_messages_for(viewer_id, include_tombstones=False)
            .with_only_columns(Message.conversation_id, func.max(Message.id))
            .where(Message.conversation_id.in_(conversation_ids))
            .group_by(Message.conversation_id)
        )
        latest_ids = [
            latest_id
            for _, latest_id in (await self.db.execute(id_statement)).all()
            if latest_id is not None
        ]
        if not latest_ids:
            return {}

        messages = await self.db.scalars(
            self._with_relations(select(Message).where(Message.id.in_(latest_ids)))
        )
        return {message.conversation_id: message for message in messages}

    async def search(
        self, *, viewer_id: str, term: str, limit: int = 30
    ) -> list[Message]:
        """Full-text-ish search over messages the viewer may actually see.

        Access scoping comes from `visible_messages_for`, so search cannot become
        a hole that returns other people's conversations. Tombstones are excluded
        because a deleted message has no text to match.
        """
        pattern = f"%{term.strip().lower()}%"
        statement = (
            visible_messages_for(viewer_id, include_tombstones=False)
            .where(
                Message.type != MessageType.SYSTEM,
                Message.body.is_not(None),
                func.lower(Message.body).like(pattern),
            )
            .order_by(Message.id.desc())
            .limit(limit)
        )
        return list(await self.db.scalars(self._with_relations(statement)))

    # ------------------------------------------------------------------
    # Writes
    # ------------------------------------------------------------------
    async def create(
        self,
        *,
        conversation_id: str,
        sender_id: str | None,
        body: str | None,
        message_type: MessageType = MessageType.TEXT,
        reply_to_id: str | None = None,
        client_nonce: str | None = None,
        expires_at=None,
        system_event: SystemEvent | None = None,
        system_meta: dict | None = None,
        occurred_at: datetime | None = None,
    ) -> Message:
        from app.core.utils import new_ulid

        message = Message(
            id=new_ulid(occurred_at=occurred_at) if occurred_at else new_ulid(),
            conversation_id=conversation_id,
            sender_id=sender_id,
            body=body,
            type=message_type,
            reply_to_id=reply_to_id,
            client_nonce=client_nonce,
            expires_at=expires_at,
            system_event=system_event,
            system_meta=system_meta,
        )
        if occurred_at:
            message.created_at = occurred_at
            message.updated_at = occurred_at
        self.db.add(message)
        await self.db.flush()
        return message

    async def create_receipts(
        self, message: Message, recipient_ids: list[str], occurred_at: datetime | None = None
    ) -> None:
        """Seed a SENT receipt per recipient at insert time.

        Creating rows up front (rather than on first delivery) means the sender's
        status aggregate has a complete denominator immediately -- "delivered to 1
        of 4" is knowable without guessing how many recipients there should be.
        """
        from app.core.utils import new_ulid

        for recipient_id in recipient_ids:
            if recipient_id == message.sender_id:
                continue
            self.db.add(
                MessageReceipt(
                    id=new_ulid(occurred_at=occurred_at) if occurred_at else new_ulid(),
                    message_id=message.id,
                    user_id=recipient_id,
                    status=ReceiptStatus.SENT,
                )
            )
        await self.db.flush()

    async def add_mentions(self, message: Message, spans: list[tuple[str, int, int]]) -> None:
        for user_id, offset, length in spans:
            self.db.add(
                MessageMention(
                    message_id=message.id, user_id=user_id, offset=offset, length=length
                )
            )
        await self.db.flush()

    async def advance_receipt(
        self, *, message_id: str, user_id: str, status: ReceiptStatus, occurred_at: datetime | None = None
    ) -> MessageReceipt | None:
        """Move a receipt forward, never backward.

        Sockets deliver out of order: a `delivered` ack can land after the user has
        already read the message. Ranking the statuses stops a late event from
        downgrading READ back to DELIVERED and making the sender's check marks
        flicker backwards.
        """
        receipt = await self.db.scalar(
            select(MessageReceipt).where(
                MessageReceipt.message_id == message_id, MessageReceipt.user_id == user_id
            )
        )
        if receipt is None:
            return None
        if RECEIPT_RANK[status] <= RECEIPT_RANK[receipt.status]:
            return receipt

        receipt.status = status
        now = occurred_at or utcnow()
        if status is ReceiptStatus.DELIVERED and receipt.delivered_at is None:
            receipt.delivered_at = now
        if status is ReceiptStatus.READ:
            receipt.read_at = now
            if receipt.delivered_at is None:
                # Reading implies delivery; backfill so the timeline is coherent.
                receipt.delivered_at = now
        await self.db.flush()
        return receipt

    async def unread_message_ids_up_to(
        self, *, conversation_id: str, user_id: str, up_to_message_id: str
    ) -> list[str]:
        """Ids of others' messages at or before a high-water mark, not yet read."""
        return list(
            await self.db.scalars(
                select(MessageReceipt.message_id)
                .join(Message, Message.id == MessageReceipt.message_id)
                .where(
                    Message.conversation_id == conversation_id,
                    MessageReceipt.user_id == user_id,
                    MessageReceipt.status != ReceiptStatus.READ,
                    Message.id <= up_to_message_id,
                )
            )
        )

    async def add_reaction(
        self, *, message_id: str, user_id: str, emoji: str, occurred_at: datetime | None = None
    ) -> MessageReaction | None:
        """Add a reaction. Returns None when it already exists (idempotent)."""
        from app.core.utils import new_ulid

        existing = await self.db.scalar(
            select(MessageReaction).where(
                MessageReaction.message_id == message_id,
                MessageReaction.user_id == user_id,
                MessageReaction.emoji == emoji,
            )
        )
        if existing is not None:
            return None
        reaction = MessageReaction(
            id=new_ulid(occurred_at=occurred_at) if occurred_at else new_ulid(),
            message_id=message_id,
            user_id=user_id,
            emoji=emoji,
            created_at=occurred_at or utcnow(),
        )
        self.db.add(reaction)
        await self.db.flush()
        return reaction

    async def remove_reaction(self, *, message_id: str, user_id: str, emoji: str) -> bool:
        reaction = await self.db.scalar(
            select(MessageReaction).where(
                MessageReaction.message_id == message_id,
                MessageReaction.user_id == user_id,
                MessageReaction.emoji == emoji,
            )
        )
        if reaction is None:
            return False
        await self.db.delete(reaction)
        await self.db.flush()
        return True

    async def hide_for_user(self, *, message_id: str, user_id: str) -> None:
        existing = await self.db.scalar(
            select(MessageDeletion).where(
                MessageDeletion.message_id == message_id, MessageDeletion.user_id == user_id
            )
        )
        if existing is not None:
            return
        self.db.add(
            MessageDeletion(message_id=message_id, user_id=user_id, created_at=utcnow())
        )
        await self.db.flush()

    async def due_for_expiry(self, *, limit: int = 500) -> list[Message]:
        """Messages whose disappearing timer has elapsed and still have content."""
        statement = (
            select(Message)
            .where(
                Message.expires_at.is_not(None),
                Message.expires_at <= utcnow(),
                Message.deleted_for_everyone.is_(False),
            )
            .order_by(Message.expires_at)
            .limit(limit)
        )
        return list(await self.db.scalars(statement.options(selectinload(Message.attachments))))

    async def count_in_conversation(self, conversation_id: str) -> int:
        return (
            await self.db.scalar(
                select(func.count())
                .select_from(Message)
                .where(and_(Message.conversation_id == conversation_id))
            )
        ) or 0
