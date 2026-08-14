"""Call history and call log management routes."""

from __future__ import annotations

from typing import Literal
from fastapi import APIRouter, Query, status

from app.core.deps import CurrentUser, DbSession
from app.schemas.call import CallLogItem
from app.schemas.common import OkResponse
from app.services.call_service import CallService
from app.services.message_service import MessageService

router = APIRouter(prefix="/calls", tags=["calls"])


@router.get("", response_model=list[CallLogItem], summary="List call logs")
async def list_calls(
    user: CurrentUser,
    db: DbSession,
    filter: Literal["all", "missed", "incoming", "outgoing"] = Query(
        default="all", description="Filter call log items"
    ),
    limit: int = Query(default=50, ge=1, le=100),
) -> list[CallLogItem]:
    service = CallService(db)
    return await service.list_calls(user.id, filter_mode=filter, limit=limit)


@router.delete("/{call_id}", response_model=OkResponse, summary="Delete a call log item from history")
async def delete_call_log(
    call_id: str,
    user: CurrentUser,
    db: DbSession,
) -> OkResponse:
    message_service = MessageService(db)
    await message_service.delete_for_me(message_id=call_id, user_id=user.id)
    return OkResponse(ok=True)
