"""Conversation and participant schemas."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum

from pydantic import AliasChoices, Field, model_validator

from app.models.enums import ConversationType, ParticipantRole
from app.schemas.common import AppModel, ResponseModel
from app.schemas.message import MessageRead
from app.schemas.user import UserPublic

# Options offered by the disappearing-messages menu, mirroring Signal's set.
DISAPPEARING_OPTIONS = (0, 30, 300, 3600, 86400, 604800)


class ConversationFilter(StrEnum):
    """Backs the conversation-list filter chips."""

    ALL = "all"
    UNREAD = "unread"
    GROUPS = "groups"
    ARCHIVED = "archived"


class ParticipantRead(ResponseModel):
    user: UserPublic
    role: ParticipantRole
    joined_at: datetime
    left_at: datetime | None = None


class ConversationRead(ResponseModel):
    """A conversation as one specific user sees it.

    Note how much of this is *per-viewer* state (unread count, pinned, muted,
    draft, my role). It comes from the participant join row, not the conversation
    row -- which is why that table exists.
    """

    id: str
    type: ConversationType
    title: str | None
    avatar_url: str | None
    created_at: datetime
    last_activity_at: datetime
    disappearing_seconds: int

    # For direct chats: the other person. Null for groups.
    counterpart: UserPublic | None = None
    participants: list[ParticipantRead] = Field(default_factory=list)
    participant_count: int = 0

    # Viewer-specific state.
    my_role: ParticipantRole = ParticipantRole.MEMBER
    unread_count: int = 0
    mention_count: int = 0
    is_pinned: bool = False
    is_muted: bool = False
    muted_until: datetime | None = None
    is_archived: bool = False
    draft_text: str | None = None
    last_read_message_id: str | None = None

    last_message: MessageRead | None = None


class DirectConversationCreate(AppModel):
    user_id: str


class GroupConversationCreate(AppModel):
    title: str = Field(min_length=1, max_length=80)
    member_ids: list[str] = Field(
        min_length=1,
        max_length=256,
        validation_alias=AliasChoices("member_ids", "memberIds", "memberUserIds", "member_user_ids"),
    )
    avatar_url: str | None = Field(default=None, max_length=512)


class ConversationUpdate(AppModel):
    """Group metadata + the disappearing timer. Admin-only, enforced in the service."""

    title: str | None = Field(default=None, min_length=1, max_length=80)
    avatar_url: str | None = Field(default=None, max_length=512)
    disappearing_seconds: int | None = None

    @model_validator(mode="after")
    def _validate(self) -> ConversationUpdate:
        if not self.model_dump(exclude_unset=True):
            raise ValueError("Provide at least one field to update.")
        if self.disappearing_seconds is not None:
            if self.disappearing_seconds not in DISAPPEARING_OPTIONS:
                raise ValueError(
                    "disappearingSeconds must be one of: "
                    + ", ".join(str(option) for option in DISAPPEARING_OPTIONS)
                )
        return self


class ConversationStateUpdate(AppModel):
    """Per-viewer flags: pin, mute, archive. Never affects other participants."""

    is_pinned: bool | None = None
    is_muted: bool | None = None
    muted_until: datetime | None = None
    is_archived: bool | None = None

    @model_validator(mode="after")
    def _require_one(self) -> ConversationStateUpdate:
        if not self.model_dump(exclude_unset=True):
            raise ValueError("Provide at least one flag to update.")
        return self


class DraftUpdate(AppModel):
    text: str | None = Field(default=None, max_length=8000)


class AddMembersRequest(AppModel):
    user_ids: list[str] = Field(min_length=1, max_length=64)


class ChangeRoleRequest(AppModel):
    role: ParticipantRole


class GroupInviteCreate(AppModel):
    """All invite expiry is bounded; permanent public group links are unsafe."""

    expires_in_hours: int = Field(default=168, ge=1, le=720)
    max_uses: int | None = Field(default=None, ge=1, le=500)


class GroupInviteRead(ResponseModel):
    id: str
    conversation_id: str
    expires_at: datetime
    max_uses: int | None
    use_count: int
    revoked: bool
    created_at: datetime
    # Only populated at creation time. List responses deliberately omit it.
    token: str | None = None
