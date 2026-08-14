"""User and settings schemas."""

from __future__ import annotations

import re
from datetime import datetime

from pydantic import Field, field_validator, model_validator

from app.models.enums import ThemeMode
from app.schemas.common import AppModel, ResponseModel

USERNAME_PATTERN = re.compile(r"^[a-z0-9_]{3,32}$")
PHONE_PATTERN = re.compile(r"^\+[1-9]\d{6,19}$")
HEX_COLOR_PATTERN = re.compile(r"^#(?:[0-9a-fA-F]{6})$")


def normalize_username(value: str) -> str:
    """Usernames are stored lowercase so lookups are unambiguous."""
    candidate = value.strip().lstrip("@").lower()
    if not USERNAME_PATTERN.match(candidate):
        raise ValueError(
            "Username must be 3-32 characters using lowercase letters, numbers or underscores."
        )
    return candidate


def normalize_phone(value: str) -> str:
    """Store phones in E.164 so the same number cannot be registered twice."""
    candidate = re.sub(r"[\s\-()]", "", value.strip())
    if not candidate.startswith("+"):
        candidate = "+" + candidate
    if not PHONE_PATTERN.match(candidate):
        raise ValueError("Phone number must be in international format, e.g. +14155550123.")
    return candidate


class UserPublic(ResponseModel):
    """A user as seen by anyone else.

    `last_seen_at` is deliberately optional: the serialiser omits it when the
    other user has disabled last-seen visibility, so the privacy setting is
    enforced by the data that leaves the server rather than by the client
    choosing not to render it.
    """

    id: str
    username: str | None
    display_name: str
    about: str | None
    avatar_url: str | None
    is_online: bool = False
    last_seen_at: datetime | None = None


class UserMe(UserPublic):
    """The authenticated user's own record, which may include private fields."""

    phone: str | None
    created_at: datetime


class UserUpdate(AppModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=64)
    about: str | None = Field(default=None, max_length=160)
    avatar_url: str | None = Field(default=None, max_length=512)
    username: str | None = None

    @field_validator("username")
    @classmethod
    def _check_username(cls, value: str | None) -> str | None:
        return normalize_username(value) if value else None


class UserSettingsRead(ResponseModel):
    accent_hex: str
    accent_name: str
    theme_mode: ThemeMode
    reduce_motion: bool
    read_receipts_enabled: bool
    last_seen_visible: bool
    typing_indicators_enabled: bool
    notification_sound: bool
    notification_toasts: bool


class UserSettingsUpdate(AppModel):
    """Every field optional: the appearance panel PATCHes only what changed."""

    accent_hex: str | None = None
    accent_name: str | None = Field(default=None, max_length=32)
    theme_mode: ThemeMode | None = None
    reduce_motion: bool | None = None
    read_receipts_enabled: bool | None = None
    last_seen_visible: bool | None = None
    typing_indicators_enabled: bool | None = None
    notification_sound: bool | None = None
    notification_toasts: bool | None = None

    @field_validator("accent_hex")
    @classmethod
    def _check_hex(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if not HEX_COLOR_PATTERN.match(value):
            raise ValueError("Accent color must be a 6-character hex string, e.g. #0F766E.")
        return value.upper()

    @model_validator(mode="after")
    def _require_at_least_one_field(self) -> UserSettingsUpdate:
        if not self.model_dump(exclude_unset=True):
            raise ValueError("Provide at least one setting to update.")
        return self


class UserReport(AppModel):
    reason: str = Field(min_length=1, max_length=128)
    details: str | None = Field(default=None, max_length=1000)
    block_user: bool = Field(default=False)
