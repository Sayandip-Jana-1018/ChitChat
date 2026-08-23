"""Data access for conversations and participants."""

from __future__ import annotations

from sqlalchemy import Select, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.utils import direct_conversation_key, utcnow
from app.models import (
    Conversation,
    ConversationParticipant,
    Message,
    MessageDeletion,
    MessageMention,
    User,
)
from app.models.enums import ConversationType, ParticipantRole
from app.repositories.visibility import not_expired
from app.schemas.conversation import ConversationFilter


class ConversationRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    # ------------------------------------------------------------------
    # Reads
    # ------------------------------------------------------------------
    def _with_relations(self, statement: Select) -> Select:
        return statement.options(
            selectinload(Conversation.participants)
            .selectinload(ConversationParticipant.user)
            .selectinload(User.settings)
        )

    async def get(self, conversation_id: str) -> Conversation | None:
        """Load a conversation with its participants.

        `populate_existing` is essential rather than decorative. The session uses
        `expire_on_commit=False` (so services can serialise a row straight after
        committing it), which means an object already in the identity map keeps its
        previously loaded collections. Re-reading after adding a member would
        otherwise return the *stale* participant list, and the response would
        under-report the group by exactly the members just added.
        """
        return await self.db.scalar(
            self._with_relations(
                select(Conversation).where(Conversation.id == conversation_id)
            ).execution_options(populate_existing=True)
        )

    async def get_participant(
        self, conversation_id: str, user_id: str
    ) -> ConversationParticipant | None:
        return await self.db.scalar(
            select(ConversationParticipant).where(
                ConversationParticipant.conversation_id == conversation_id,
                ConversationParticipant.user_id == user_id,
            )
        )

    async def active_participant_ids(self, conversation_id: str) -> list[str]:
        """User ids currently in the conversation -- the socket fan-out target."""
        return list(
            await self.db.scalars(
                select(ConversationParticipant.user_id).where(
                    ConversationParticipant.conversation_id == conversation_id,
                    ConversationParticipant.left_at.is_(None),
                )
            )
        )

    async def find_direct(self, user_a: str, user_b: str) -> Conversation | None:
        return await self.db.scalar(
            self._with_relations(
                select(Conversation).where(
                    Conversation.direct_key == direct_conversation_key(user_a, user_b)
                )
            )
        )

    async def list_for_user(
        self,
        user_id: str,
        *,
        conversation_filter: ConversationFilter = ConversationFilter.ALL,
    ) -> list[Conversation]:
        """The conversation list, ordered the way the sidebar renders it.

        Pinned conversations float to the top, then most-recent-activity first.
        Ordering in SQL (rather than sorting in Python) keeps it correct when the
        list is long and lets the composite index do the work.
        """
        statement = (
            select(Conversation)
            .join(
                ConversationParticipant,
                ConversationParticipant.conversation_id == Conversation.id,
            )
            .where(
                ConversationParticipant.user_id == user_id,
                ConversationParticipant.left_at.is_(None),
            )
        )

        if conversation_filter is ConversationFilter.ARCHIVED:
            statement = statement.where(ConversationParticipant.is_archived.is_(True))
        else:
            # Archived conversations are hidden from every other filter, exactly
            # like Signal: they only reappear in the Archived view.
            statement = statement.where(ConversationParticipant.is_archived.is_(False))

        if conversation_filter is ConversationFilter.GROUPS:
            statement = statement.where(Conversation.type == ConversationType.GROUP)
        elif conversation_filter is ConversationFilter.UNREAD:
            statement = statement.where(self._unread_exists_clause(user_id))

        statement = statement.order_by(
            ConversationParticipant.is_pinned.desc(),
            Conversation.last_activity_at.desc(),
        )
        return list(await self.db.scalars(self._with_relations(statement)))

    # ------------------------------------------------------------------
    # Unread counting (derived, never stored)
    # ------------------------------------------------------------------
    def _unread_conditions(self, user_id: str, participant_alias=ConversationParticipant):
        """Conditions defining "a message that counts as unread for this user".

        Deliberately excludes the user's own messages (obviously), system messages
        (a group rename should not create a badge), tombstones, expired messages
        and anything the user deleted for themselves. The read pointer comparison
        is a plain string comparison because ULIDs sort chronologically.
        """
        return and_(
            Message.conversation_id == participant_alias.conversation_id,
            Message.sender_id.is_not(None),
            Message.sender_id != user_id,
            Message.deleted_for_everyone.is_(False),
            not_expired(),
            or_(
                participant_alias.last_read_message_id.is_(None),
                Message.id > participant_alias.last_read_message_id,
            ),
            ~select(MessageDeletion.id)
            .where(
                MessageDeletion.message_id == Message.id,
                MessageDeletion.user_id == user_id,
            )
            .exists(),
        )

    def _unread_exists_clause(self, user_id: str):
        return select(Message.id).where(self._unread_conditions(user_id)).exists()

    async def unread_count(self, participant: ConversationParticipant) -> int:
        """Count unread messages for one participant row."""
        conditions = and_(
            Message.conversation_id == participant.conversation_id,
            Message.sender_id.is_not(None),
            Message.sender_id != participant.user_id,
            Message.deleted_for_everyone.is_(False),
            not_expired(),
            ~select(MessageDeletion.id)
            .where(
                MessageDeletion.message_id == Message.id,
                MessageDeletion.user_id == participant.user_id,
            )
            .exists(),
        )
        if participant.last_read_message_id is not None:
            conditions = and_(conditions, Message.id > participant.last_read_message_id)

        return (await self.db.scalar(select(func.count()).select_from(Message).where(conditions))) or 0

    async def mention_count(self, participant: ConversationParticipant) -> int:
        """Unread @mentions, which the UI badges differently from plain unread."""
        conditions = and_(
            MessageMention.user_id == participant.user_id,
            Message.id == MessageMention.message_id,
            Message.conversation_id == participant.conversation_id,
            Message.sender_id != participant.user_id,
            Message.deleted_for_everyone.is_(False),
            not_expired(),
        )
        if participant.last_read_message_id is not None:
            conditions = and_(conditions, Message.id > participant.last_read_message_id)

        return (
            await self.db.scalar(
                select(func.count()).select_from(MessageMention).join(Message, Message.id == MessageMention.message_id).where(conditions)
            )
        ) or 0

    async def unread_counts_for_user(self, user_id: str) -> dict[str, int]:
        """Unread counts for every conversation the user is in, in one query.

        The conversation list used to call `unread_count()` once per row, so a
        30-conversation inbox cost 30 COUNT(*) queries (and another 30 for
        mentions, plus a participant lookup each -- ~90 queries for one screen).
        This collapses the unread half to a single grouped aggregate.

        It reuses `_unread_conditions()` as the join predicate so the definition of
        "unread" lives in exactly one place: the per-row and batched forms cannot
        drift apart and start disagreeing about what deserves a badge.
        """
        statement = (
            select(ConversationParticipant.conversation_id, func.count(Message.id))
            .join(Message, self._unread_conditions(user_id))
            .where(
                ConversationParticipant.user_id == user_id,
                ConversationParticipant.left_at.is_(None),
            )
            .group_by(ConversationParticipant.conversation_id)
        )
        result = await self.db.execute(statement)
        return {conversation_id: count for conversation_id, count in result.all()}

    async def mention_counts_for_user(self, user_id: str) -> dict[str, int]:
        """Unread @mention counts for every conversation, in one query.

        Mirrors `mention_count()`'s predicates exactly (sender is not the viewer,
        not deleted-for-everyone, not expired, after the read pointer) so the batch
        and per-row forms agree.
        """
        statement = (
            select(ConversationParticipant.conversation_id, func.count())
            .select_from(ConversationParticipant)
            .join(Message, Message.conversation_id == ConversationParticipant.conversation_id)
            .join(
                MessageMention,
                and_(
                    MessageMention.message_id == Message.id,
                    MessageMention.user_id == user_id,
                ),
            )
            .where(
                ConversationParticipant.user_id == user_id,
                ConversationParticipant.left_at.is_(None),
                Message.sender_id != user_id,
                Message.deleted_for_everyone.is_(False),
                not_expired(),
                or_(
                    ConversationParticipant.last_read_message_id.is_(None),
                    Message.id > ConversationParticipant.last_read_message_id,
                ),
            )
            .group_by(ConversationParticipant.conversation_id)
        )
        result = await self.db.execute(statement)
        return {conversation_id: count for conversation_id, count in result.all()}

    # ------------------------------------------------------------------
    # Writes
    # ------------------------------------------------------------------
    async def create_direct(self, user_a: str, user_b: str, occurred_at: datetime | None = None) -> Conversation:
        from app.core.utils import new_ulid

        now = occurred_at or utcnow()
        conversation = Conversation(
            id=new_ulid(occurred_at=occurred_at) if occurred_at else new_ulid(),
            type=ConversationType.DIRECT,
            direct_key=direct_conversation_key(user_a, user_b),
            created_by=user_a,
            created_at=now,
            updated_at=now,
            last_activity_at=now,
        )
        self.db.add(conversation)
        await self.db.flush()
        self.db.add_all(
            [
                ConversationParticipant(
                    id=new_ulid(occurred_at=occurred_at) if occurred_at else new_ulid(),
                    conversation_id=conversation.id,
                    user_id=user_a,
                    joined_at=now,
                    created_at=now,
                    updated_at=now,
                ),
                ConversationParticipant(
                    id=new_ulid(occurred_at=occurred_at) if occurred_at else new_ulid(),
                    conversation_id=conversation.id,
                    user_id=user_b,
                    joined_at=now,
                    created_at=now,
                    updated_at=now,
                ),
            ]
        )
        await self.db.flush()
        return conversation

    async def create_group(
        self,
        *,
        title: str,
        creator_id: str,
        member_ids: list[str],
        avatar_url: str | None,
        occurred_at: datetime | None = None,
    ) -> Conversation:
        from app.core.utils import new_ulid

        now = occurred_at or utcnow()
        conversation = Conversation(
            id=new_ulid(occurred_at=occurred_at) if occurred_at else new_ulid(),
            type=ConversationType.GROUP,
            title=title,
            avatar_url=avatar_url,
            created_by=creator_id,
            created_at=now,
            updated_at=now,
            last_activity_at=now,
        )
        self.db.add(conversation)
        await self.db.flush()

        # The creator is automatically an admin; everyone else starts as a member.
        self.db.add(
            ConversationParticipant(
                id=new_ulid(occurred_at=occurred_at) if occurred_at else new_ulid(),
                conversation_id=conversation.id,
                user_id=creator_id,
                role=ParticipantRole.ADMIN,
                joined_at=now,
                created_at=now,
                updated_at=now,
            )
        )
        for member_id in member_ids:
            if member_id == creator_id:
                continue
            self.db.add(
                ConversationParticipant(
                    id=new_ulid(occurred_at=occurred_at) if occurred_at else new_ulid(),
                    conversation_id=conversation.id,
                    user_id=member_id,
                    role=ParticipantRole.MEMBER,
                    joined_at=now,
                    created_at=now,
                    updated_at=now,
                )
            )
        await self.db.flush()
        return conversation

    async def add_participant(
        self, conversation_id: str, user_id: str, *, role: ParticipantRole = ParticipantRole.MEMBER
    ) -> ConversationParticipant:
        """Add a member, or reactivate one who previously left.

        Reactivating rather than inserting keeps the UNIQUE(conversation, user)
        constraint satisfiable and preserves their history and read pointer.
        """
        existing = await self.get_participant(conversation_id, user_id)
        if existing is not None:
            existing.left_at = None
            existing.role = role
            existing.joined_at = utcnow()
            await self.db.flush()
            return existing

        participant = ConversationParticipant(
            conversation_id=conversation_id, user_id=user_id, role=role
        )
        self.db.add(participant)
        await self.db.flush()
        return participant

    async def admin_count(self, conversation_id: str) -> int:
        return (
            await self.db.scalar(
                select(func.count())
                .select_from(ConversationParticipant)
                .where(
                    ConversationParticipant.conversation_id == conversation_id,
                    ConversationParticipant.left_at.is_(None),
                    ConversationParticipant.role == ParticipantRole.ADMIN,
                )
            )
        ) or 0

    async def active_count(self, conversation_id: str) -> int:
        return (
            await self.db.scalar(
                select(func.count())
                .select_from(ConversationParticipant)
                .where(
                    ConversationParticipant.conversation_id == conversation_id,
                    ConversationParticipant.left_at.is_(None),
                )
            )
        ) or 0

    async def touch(self, conversation: Conversation) -> None:
        conversation.last_activity_at = utcnow()
        await self.db.flush()
