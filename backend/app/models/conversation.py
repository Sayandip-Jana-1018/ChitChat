"""Conversations (direct + group) and the participant join table."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.utils import utcnow
from app.db.base import Base, Timestamped, ULIDPrimaryKey
from app.db.types import str_enum
from app.models.enums import ConversationType, ParticipantRole

if TYPE_CHECKING:
    from app.models.message import Message
    from app.models.user import User


class Conversation(Base, ULIDPrimaryKey, Timestamped):
    """A thread: either a 1:1 direct chat or a named group.

    Both kinds share one table because everything downstream (messages,
    receipts, reactions, attachments, disappearing timers) is identical for both;
    only the metadata and permission rules differ. Splitting them would duplicate
    the entire message subtree.
    """

    __tablename__ = "conversations"
    __table_args__ = (
        # A direct chat has no title and must have a direct_key; a group is the
        # inverse. Encoding this as a CHECK stops malformed rows at the DB layer.
        CheckConstraint(
            "(type = 'direct' AND direct_key IS NOT NULL AND title IS NULL)"
            " OR (type = 'group' AND direct_key IS NULL AND title IS NOT NULL)",
            name="type_shape",
        ),
        CheckConstraint("disappearing_seconds >= 0", name="disappearing_non_negative"),
        Index("ix_conversations_last_activity_at", "last_activity_at"),
    )

    type: Mapped[ConversationType] = mapped_column(str_enum(ConversationType))
    title: Mapped[str | None] = mapped_column(String(80))
    avatar_url: Mapped[str | None] = mapped_column(String(512))
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    # Sorted "userA:userB" key, UNIQUE for direct chats. This makes "at most one
    # DM per pair" a database guarantee instead of an application-level check
    # that a race between two simultaneous "message request" clicks could defeat.
    direct_key: Mapped[str | None] = mapped_column(String(64), unique=True)

    # 0 = disappearing messages off. Any other value is the TTL applied to newly
    # sent messages in this conversation.
    disappearing_seconds: Mapped[int] = mapped_column(Integer, default=0)

    # Denormalised sort key for the conversation list. Updating one indexed column
    # on send is dramatically cheaper than a correlated MAX(created_at) subquery
    # across the whole message table on every list render.
    last_activity_at: Mapped[datetime] = mapped_column(default=utcnow)

    participants: Mapped[list[ConversationParticipant]] = relationship(
        back_populates="conversation",
        cascade="all, delete-orphan",
    )
    messages: Mapped[list[Message]] = relationship(
        back_populates="conversation",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class ConversationParticipant(Base, ULIDPrimaryKey, Timestamped):
    """Membership row carrying all *per-user* conversation state.

    This is the heart of the schema. Pinning, muting, archiving, the read
    pointer and the draft are properties of the (user, conversation) pair, not of
    the conversation -- so they live here rather than being duplicated onto
    `conversations` or crammed into a JSON blob.

    Note what is deliberately absent: an `unread_count` column. Unread is derived
    (`COUNT(messages WHERE id > last_read_message_id AND sender_id != me)`)
    because a stored counter has to be incremented on every fan-out and
    decremented on every read, and any missed path leaves a badge that is wrong
    forever. Deriving it from the read pointer cannot drift.
    """

    __tablename__ = "conversation_participants"
    __table_args__ = (
        UniqueConstraint("conversation_id", "user_id"),
        Index("ix_conversation_participants_user_active", "user_id", "left_at"),
    )

    conversation_id: Mapped[str] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    role: Mapped[ParticipantRole] = mapped_column(
        str_enum(ParticipantRole), default=ParticipantRole.MEMBER
    )

    joined_at: Mapped[datetime] = mapped_column(default=utcnow)
    # Soft membership end: kept (rather than deleting the row) so the user's
    # historical messages still resolve a sender, and so "X left" stays truthful.
    left_at: Mapped[datetime | None] = mapped_column()

    # Read pointer. Because message ids are ULIDs (time-sortable), a single id
    # comparison replaces both a timestamp and a counter.
    last_read_message_id: Mapped[str | None] = mapped_column(
        ForeignKey("messages.id", ondelete="SET NULL")
    )
    last_read_at: Mapped[datetime | None] = mapped_column()

    is_pinned: Mapped[bool] = mapped_column(Boolean, default=False)
    is_muted: Mapped[bool] = mapped_column(Boolean, default=False)
    muted_until: Mapped[datetime | None] = mapped_column()
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)

    # Per-conversation unsent composer text, persisted server-side so a draft
    # survives switching device as well as switching conversation.
    draft_text: Mapped[str | None] = mapped_column(Text)
    draft_updated_at: Mapped[datetime | None] = mapped_column()

    conversation: Mapped[Conversation] = relationship(back_populates="participants")
    user: Mapped[User] = relationship(back_populates="participations")

    @property
    def is_active(self) -> bool:
        return self.left_at is None
