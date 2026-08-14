"""User profile, search and settings routes."""

from __future__ import annotations

from fastapi import APIRouter, Query

from app.core.deps import CurrentUser, DbSession
from app.repositories.user_repo import UserRepository
from app.schemas.common import OkResponse
from app.schemas.user import (
    UserMe,
    UserPublic,
    UserReport,
    UserSettingsRead,
    UserSettingsUpdate,
    UserUpdate,
)
from app.services.contact_service import ContactService
from app.services.serializers import serialize_me, serialize_settings, serialize_user
from app.services.user_service import UserService
from app.realtime.connection_manager import manager
from app.realtime.events import EventType, event

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/me", response_model=UserMe, summary="Own profile")
async def get_me(user: CurrentUser) -> UserMe:
    return serialize_me(user)


@router.patch("/me", response_model=UserMe, summary="Update own profile")
async def update_me(payload: UserUpdate, user: CurrentUser, db: DbSession) -> UserMe:
    return serialize_me(await UserService(db).update_profile(user, payload))


@router.get(
    "/me/settings",
    response_model=UserSettingsRead,
    summary="Appearance, privacy and notification preferences",
)
async def get_my_settings(user: CurrentUser) -> UserSettingsRead:
    return serialize_settings(user)


@router.patch(
    "/me/settings",
    response_model=UserSettingsRead,
    summary="Partially update preferences (theme, privacy, notifications)",
)
async def update_my_settings(
    payload: UserSettingsUpdate,
    user: CurrentUser,
    db: DbSession,
) -> UserSettingsRead:
    await UserService(db).update_settings(user, payload)
    result = serialize_settings(user)
    # Settings are account data, not just a local UI preference. Other open
    # tabs/devices receive the canonical server result after the transaction
    # commits, while a reconnect still hydrates correctly through REST.
    await manager.send_to_user(
        user.id,
        event(EventType.SETTINGS_UPDATED, settings=result.model_dump(by_alias=True, mode="json")),
    )
    return result


@router.get(
    "/search",
    response_model=list[UserPublic],
    summary="Find registered users by username, name or phone",
)
async def search_users(
    user: CurrentUser,
    db: DbSession,
    q: str = Query(min_length=1, max_length=64, description="Search term"),
    limit: int = Query(default=20, ge=1, le=50),
) -> list[UserPublic]:
    results = await UserRepository(db).search(query=q, viewer_id=user.id, limit=limit)
    return [serialize_user(found, viewer_id=user.id) for found in results]


@router.get("/{user_id}", response_model=UserPublic, summary="Fetch a single user")
async def get_user(user_id: str, user: CurrentUser, db: DbSession) -> UserPublic:
    found = await UserService(db).get_or_404(user_id)
    return serialize_user(found, viewer_id=user.id)


@router.post("/{user_id}/report", response_model=OkResponse, summary="Report a user")
async def report_user(
    user_id: str,
    payload: UserReport,
    user: CurrentUser,
    db: DbSession,
) -> OkResponse:
    target = await UserService(db).get_or_404(user_id)
    if payload.block_user:
        await ContactService(db).set_blocked(owner_id=user.id, user_id=target.id, blocked=True)
    return OkResponse()
