"""Message schemas."""

from __future__ import annotations

from datetime import datetime

from pydantic import Field, model_validator

from app.models.enums import AttachmentKind, LinkPreviewStatus, MessageType, ReceiptStatus, SystemEvent
from app.schemas.common import AppModel, ResponseModel
from app.schemas.user import UserPublic

MAX_BODY_LENGTH = 8000


class AttachmentRead(ResponseModel):
    id: str
    kind: AttachmentKind
    url: str
    original_filename: str
    mime_type: str
    size_bytes: int
    width: int | None = None
    height: int | None = None
    duration_ms: int | None = None
    waveform: list[float] | None = None


class LinkPreviewRead(ResponseModel):
    url: str
    canonical_url: str | None = None
    title: str | None = None
    description: str | None = None
    image_url: str | None = None
    site_name: str | None = None
    status: LinkPreviewStatus


class ReactionSummary(ResponseModel):
    """Reactions aggregated for display.

    Aggregated server-side rather than shipping raw rows: the bubble needs
    "üëç 3" plus the names for the tooltip, and computing that on the client for
    every message on every render is wasted work.
    """

    emoji: str
    count: int
    users: list[UserPublic]
    reacted_by_me: bool


class MentionRead(ResponseModel):
    user_id: str
    offset: int
    length: int


class MessageReceiptRead(ResponseModel):
    user_id: str
    status: ReceiptStatus
    delivered_at: datetime | None = None
    read_at: datetime | None = None


class QuotedMessage(ResponseModel):
    """A compact snapshot of a quoted message.

    Flattened rather than nesting a full MessageRead, which would recurse
    unboundedly through reply chains. Signal shows one level of quote, so one
    level is what the API returns.
    """

    id: str
    sender_id: str | None
    sender_display_name: str | None
    type: MessageType
    body: str | None
    is_deleted: bool = False
    attachment_kind: AttachmentKind | None = None


class MessageRead(ResponseModel):
    id: str
    conversation_id: str
    sender: UserPublic | None
    type: MessageType
    body: str | None
    created_at: datetime

    is_edited: bool = False
    edited_at: datetime | None = None
    is_deleted: bool = False

    reply_to: QuotedMessage | None = None
    attachments: list[AttachmentRead] = Field(default_factory=list)
    reactions: list[ReactionSummary] = Field(default_factory=list)
    mentions: list[MentionRead] = Field(default_factory=list)
    link_previews: list[LinkPreviewRead] = Field(default_factory=list)

    # System-message rendering data ("Alice added Bob").
    system_event: SystemEvent | None = None
    system_meta: dict | None = None

    expires_at: datetime | None = None

    # The sender's view of delivery. Aggregated to the *weakest* status across
    # recipients, which is what Signal's single check-mark pair represents in a
    # group: "delivered" only once everyone has it, "read" only once all have read.
    status: ReceiptStatus | None = None
    read_count: int = 0
    delivered_count: int = 0
    recipient_count: int = 0

    # Echoed back so an optimistic bubble can be reconciled with the server row.
    client_nonce: str | None = None

    is_pinned: bool = False
    is_starred: bool = False
    poll: dict | None = None


class MessageCreate(AppModel):
    body: str | None = Field(default=None, max_length=MAX_BODY_LENGTH)
    type: MessageType = MessageType.TEXT
    reply_to_id: str | None = None
    attachment_ids: list[str] = Field(default_factory=list, max_length=10)
    # Client-generated idempotency key. Optional so curl/docs usage stays simple,
    # but the frontend always sends one.
    client_nonce: str | None = Field(default=None, max_length=36)
    mention_user_ids: list[str] = Field(default_factory=list, max_length=64)

    @model_validator(mode="after")
    def _require_content(self) -> MessageCreate:
        if self.type is MessageType.SYSTEM:
            raise ValueError("System messages cannot be created directly.")
        if not (self.body or "").strip() and not self.attachment_ids:
            raise ValueError("A message needs text or at least one attachment.")
        return self


class MessageUpdate(AppModel):
    body: str = Field(min_length=1, max_length=MAX_BODY_LENGTH)


class ReactionCreate(AppModel):
    emoji: str = Field(min_length=1, max_length=16)


class MessageForward(AppModel):
    message_ids: list[str] = Field(min_length=1, max_length=20)
    conversation_ids: list[str] = Field(min_length=1, max_length=20)


class PollVoteRequest(AppModel):
    option_index: int = Field(ge=0)


class PollCreateRequest(AppModel):
    question: str = Field(min_length=1, max_length=256)
    options: list[str] = Field(min_length=2, max_length=10)


class ReadReceiptRequest(AppModel):
    """Mark everything up to and including a message as read.

    A high-water mark rather than a list of ids: it is one indexed comparison, it
    is idempotent, and it cannot get out of order if two batches race.
    """

    message_id: str
