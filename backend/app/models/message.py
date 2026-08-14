"""Messages and their satellite tables: receipts, reactions, mentions, deletions."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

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
from app.models.enums import MessageType, ReceiptStatus, SystemEvent

if TYPE_CHECKING:
    from app.models.attachment import Attachment
    from app.models.conversation import Conversation
    from app.models.link_preview import LinkPreview
    from app.models.user import User


class Message(Base, ULIDPrimaryKey, Timestamped):
    """A single message in a conversation.

    One table covers text, media, voice notes and system events, discriminated by
    `type`. System events (member added/left, group renamed, ...) live here rather
    than in a separate `conversation_events` table specifically because Signal
    renders them *inline in the thread* -- keeping them as messages means
    pagination, ordering and day-dividers work for them for free.
    """

    __tablename__ = "messages"
    __table_args__ = (
        # Idempotent sends: a client generates a nonce per composed message, so a
        # retry after a network blip cannot create a duplicate. Also the key the
        # frontend uses to reconcile its optimistic bubble with the server row.
        UniqueConstraint("sender_id", "client_nonce"),
        # System messages have no sender and carry an event; ordinary messages
        # have a sender and no event.
        CheckConstraint(
            "(type = 'system' AND system_event IS NOT NULL)"
            " OR (type <> 'system' AND sender_id IS NOT NULL AND system_event IS NULL)",
            name="system_shape",
        ),
        # The primary read path: newest-first within a conversation, which this
        # composite index serves directly (ULID ids sort chronologically).
        Index("ix_messages_conversation_id_id", "conversation_id", "id"),
        # Lets the disappearing-message sweeper find due rows without a full scan.
        Index("ix_messages_expires_at", "expires_at"),
    )

    conversation_id: Mapped[str] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE"), index=True
    )
    # NULL for system messages, which are authored by the system, not a user.
    sender_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), index=True
    )
    type: Mapped[MessageType] = mapped_column(str_enum(MessageType), default=MessageType.TEXT)
    body: Mapped[str | None] = mapped_column(Text)

    # Quote/reply target. SET NULL rather than CASCADE: deleting the quoted
    # message must not delete the reply, it just loses its quote block.
    reply_to_id: Mapped[str | None] = mapped_column(
        ForeignKey("messages.id", ondelete="SET NULL")
    )

    is_edited: Mapped[bool] = mapped_column(Boolean, default=False)
    edited_at: Mapped[datetime | None] = mapped_column()

    # Tombstone, not a row deletion: the bubble must survive as "This message was
    # deleted" for everyone who already had it.
    deleted_for_everyone: Mapped[bool] = mapped_column(Boolean, default=False)
    deleted_at: Mapped[datetime | None] = mapped_column()

    system_event: Mapped[SystemEvent | None] = mapped_column(str_enum(SystemEvent))
    # Actor/target ids for rendering "Alice added Bob" without extra queries.
    system_meta: Mapped[dict[str, Any] | None] = mapped_column()

    # When set, the sweeper deletes this message's content at/after this instant.
    expires_at: Mapped[datetime | None] = mapped_column()

    client_nonce: Mapped[str | None] = mapped_column(String(36))

    conversation: Mapped[Conversation] = relationship(back_populates="messages")
    sender: Mapped[User | None] = relationship(lazy="joined")
    reply_to: Mapped[Message | None] = relationship(remote_side="Message.id", lazy="joined")

    attachments: Mapped[list[Attachment]] = relationship(
        back_populates="message", cascade="all, delete-orphan", lazy="selectin"
    )
    reactions: Mapped[list[MessageReaction]] = relationship(
        back_populates="message", cascade="all, delete-orphan", lazy="selectin"
    )
    receipts: Mapped[list[MessageReceipt]] = relationship(
        back_populates="message", cascade="all, delete-orphan", lazy="selectin"
    )
    mentions: Mapped[list[MessageMention]] = relationship(
        back_populates="message", cascade="all, delete-orphan", lazy="selectin"
    )
    link_previews: Mapped[list[LinkPreview]] = relationship(
        back_populates="message", cascade="all, delete-orphan", lazy="selectin"
    )

    @property
    def is_system(self) -> bool:
        return self.type is MessageType.SYSTEM


class MessageDeletion(Base, ULIDPrimaryKey):
    """A per-user "delete for me" record.

    Hiding a message for one participant cannot mutate the shared message row, so
    it is recorded here and filtered out in the shared visibility query. Deleting
    for *everyone* is the tombstone on `Message` instead.
    """

    __tablename__ = "message_deletions"
    __table_args__ = (UniqueConstraint("message_id", "user_id"),)

    message_id: Mapped[str] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column()


class MessageReceipt(Base, ULIDPrimaryKey):
    """Delivery/read state of one message for one recipient.

    Per-recipient rather than a single status column on the message: that is
    precisely what makes group read state possible ("read by 3 of 5"), and it lets
    a 1:1 chat render Signal's check-mark ladder from the same data.
    """

    __tablename__ = "message_receipts"
    __table_args__ = (
        UniqueConstraint("message_id", "user_id"),
        Index("ix_message_receipts_user_id_status", "user_id", "status"),
    )

    message_id: Mapped[str] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    status: Mapped[ReceiptStatus] = mapped_column(
        str_enum(ReceiptStatus), default=ReceiptStatus.SENT
    )
    delivered_at: Mapped[datetime | None] = mapped_column()
    read_at: Mapped[datetime | None] = mapped_column()

    message: Mapped[Message] = relationship(back_populates="receipts")
    user: Mapped[User] = relationship(lazy="joined")


class MessageReaction(Base, ULIDPrimaryKey):
    """An emoji reaction. One row per (message, user, emoji)."""

    __tablename__ = "message_reactions"
    __table_args__ = (UniqueConstraint("message_id", "user_id", "emoji"),)

    message_id: Mapped[str] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    emoji: Mapped[str] = mapped_column(String(16))
    created_at: Mapped[datetime] = mapped_column()

    message: Mapped[Message] = relationship(back_populates="reactions")
    user: Mapped[User] = relationship(lazy="joined")


class MessageMention(Base, ULIDPrimaryKey):
    """A resolved @mention span inside a message body.

    Storing the offset/length at send time means the client never has to re-parse
    or fuzzy-match display names to highlight mentions, and it makes "was I
    mentioned?" an indexed lookup for notification purposes.
    """

    __tablename__ = "message_mentions"
    __table_args__ = (UniqueConstraint("message_id", "user_id", "offset"),)

    message_id: Mapped[str] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    offset: Mapped[int] = mapped_column(Integer)
    length: Mapped[int] = mapped_column(Integer)

    message: Mapped[Message] = relationship(back_populates="mentions")
    user: Mapped[User] = relationship(lazy="joined")


class PinnedMessage(Base, ULIDPrimaryKey):
    """A message pinned in a conversation."""

    __tablename__ = "pinned_messages"
    __table_args__ = (UniqueConstraint("conversation_id", "message_id"),)

    conversation_id: Mapped[str] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE"), index=True
    )
    message_id: Mapped[str] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), index=True
    )
    pinned_by_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(default=utcnow)

    message: Mapped[Message] = relationship(lazy="joined")
    pinned_by: Mapped[User] = relationship(lazy="joined")


class StarredMessage(Base, ULIDPrimaryKey):
    """A message bookmarked/starred by a user."""

    __tablename__ = "starred_messages"
    __table_args__ = (UniqueConstraint("user_id", "message_id"),)

    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    message_id: Mapped[str] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(default=utcnow)

    message: Mapped[Message] = relationship(lazy="joined")
    user: Mapped[User] = relationship(lazy="joined")


class PollVote(Base, ULIDPrimaryKey):
    """A vote on a poll message."""

    __tablename__ = "poll_votes"
    __table_args__ = (UniqueConstraint("message_id", "user_id"),)

    message_id: Mapped[str] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    option_index: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(default=utcnow)

    message: Mapped[Message] = relationship(lazy="joined")
    user: Mapped[User] = relationship(lazy="joined")

