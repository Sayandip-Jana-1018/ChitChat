"""Message mutation routes (edit, delete, react, forward)."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Query

from app.core.deps import CurrentUser, DbSession
from app.core.ratelimit import RateLimit
from app.schemas.common import OkResponse
from app.schemas.message import (
    MessageForward,
    MessageRead,
    MessageUpdate,
    PollCreateRequest,
    PollVoteRequest,
    ReactionCreate,
)
from app.services.message_service import MessageService

router = APIRouter(prefix="/messages", tags=["messages"])


# Registered before /{message_id} on purpose: routes are matched in declaration
# order, so a literal path placed after a parameterised one is only reachable by
# accident of HTTP method. Static first is the rule.
@router.post(
    "/forward",
    response_model=list[MessageRead],
    summary="Forward messages into other conversations",
)
async def forward_messages(
    payload: MessageForward, user: CurrentUser, db: DbSession
) -> list[MessageRead]:
    return await MessageService(db).forward(
        message_ids=payload.message_ids,
        conversation_ids=payload.conversation_ids,
        user_id=user.id,
    )


@router.get(
    "/starred",
    response_model=list[MessageRead],
    summary="List all starred/bookmarked messages for the user",
)
async def list_starred_messages(
    user: CurrentUser,
    db: DbSession,
    limit: int = Query(default=50, ge=1, le=100),
) -> list[MessageRead]:
    return await MessageService(db).list_starred(user_id=user.id, limit=limit)


@router.get("/{message_id}", response_model=MessageRead, summary="Fetch a single message")
async def get_message(message_id: str, user: CurrentUser, db: DbSession) -> MessageRead:
    service = MessageService(db)
    message = await service.get_visible_or_404(message_id, user.id)
    from app.services.message_serializer import serialize_message

    return serialize_message(message, viewer_id=user.id)


@router.patch("/{message_id}", response_model=MessageRead, summary="Edit your own message")
async def edit_message(
    message_id: str, payload: MessageUpdate, user: CurrentUser, db: DbSession
) -> MessageRead:
    return await MessageService(db).edit(
        message_id=message_id, editor_id=user.id, payload=payload
    )


@router.delete(
    "/{message_id}",
    response_model=OkResponse,
    summary="Delete a message for yourself, or retract it for everyone",
)
async def delete_message(
    message_id: str,
    user: CurrentUser,
    db: DbSession,
    scope: Literal["me", "everyone"] = Query(
        default="me",
        description="'everyone' is sender-only and time-limited",
    ),
) -> OkResponse:
    service = MessageService(db)
    if scope == "everyone":
        await service.delete_for_everyone(message_id=message_id, user_id=user.id)
    else:
        await service.delete_for_me(message_id=message_id, user_id=user.id)
    return OkResponse()


@router.post(
    "/{message_id}/reactions",
    response_model=MessageRead,
    summary="React to a message",
)
async def add_reaction(
    message_id: str, payload: ReactionCreate, user: CurrentUser, db: DbSession
) -> MessageRead:
    return await MessageService(db).add_reaction(
        message_id=message_id, user_id=user.id, emoji=payload.emoji
    )


@router.delete(
    "/{message_id}/reactions/{emoji}",
    response_model=MessageRead,
    summary="Remove your reaction",
)
async def remove_reaction(
    message_id: str, emoji: str, user: CurrentUser, db: DbSession
) -> MessageRead:
    return await MessageService(db).remove_reaction(
        message_id=message_id, user_id=user.id, emoji=emoji
    )


@router.post(
    "/{message_id}/star",
    summary="Toggle star/bookmark on a message",
)
async def toggle_star_message(
    message_id: str, user: CurrentUser, db: DbSession
) -> dict:
    return await MessageService(db).toggle_star(
        message_id=message_id, user_id=user.id
    )


@router.post(
    "/{message_id}/poll/vote",
    response_model=MessageRead,
    summary="Vote on a poll option",
    dependencies=[Depends(RateLimit("polls:vote", 30, 60))],
)
async def vote_poll(
    message_id: str, payload: PollVoteRequest, user: CurrentUser, db: DbSession
) -> MessageRead:
    return await MessageService(db).vote_poll(
        message_id=message_id, user_id=user.id, option_index=payload.option_index
    )
