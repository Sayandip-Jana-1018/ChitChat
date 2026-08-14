from __future__ import annotations

from datetime import datetime
from typing import Literal
from app.schemas.common import ResponseModel
from app.schemas.user import UserPublic


class CallLogItem(ResponseModel):
    id: str
    conversation_id: str
    conversation_title: str
    conversation_type: str
    avatar_url: str | None = None
    caller: UserPublic | None = None
    call_type: Literal["audio", "video"]
    is_missed: bool
    is_outgoing: bool
    duration_formatted: str
    duration_seconds: int
    created_at: datetime
