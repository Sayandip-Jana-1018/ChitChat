"""Contact schemas."""

from __future__ import annotations

from datetime import datetime

from pydantic import Field

from app.schemas.common import AppModel, ResponseModel
from app.schemas.user import UserPublic


class ContactRead(ResponseModel):
    id: str
    user: UserPublic
    nickname: str | None = None
    is_blocked: bool = False
    blocked_at: datetime | None = None
    created_at: datetime


class ContactCreate(AppModel):
    user_id: str
    nickname: str | None = Field(default=None, max_length=64)


class ContactUpdate(AppModel):
    nickname: str | None = Field(default=None, max_length=64)
