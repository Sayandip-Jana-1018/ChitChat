"""User profile and preference rules."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import BadRequest, Conflict, ErrorCode, NotFound
from app.models import User, UserSettings
from app.realtime.connection_manager import manager
from app.realtime.events import EventType, event
from app.repositories.user_repo import UserRepository
from app.schemas.user import UserSettingsUpdate, UserUpdate
from app.services.serializers import serialize_settings, serialize_user


class UserService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.users = UserRepository(db)

    async def get_or_404(self, user_id: str) -> User:
        user = await self.users.get(user_id)
        if user is None:
            raise NotFound("No such user.", code=ErrorCode.USER_NOT_FOUND)
        return user

    async def update_profile(self, user: User, payload: UserUpdate) -> User:
        data = payload.model_dump(exclude_unset=True)

        if "username" in data and data["username"] is None and user.phone is None:
            # An account needs a durable sign-in identifier. Returning a 400 here
            # is preferable to letting SQLite raise a raw CHECK error after the
            # assignment, which would otherwise surface as an opaque 500.
            raise BadRequest("A username is required until a phone number is added.")

        if "username" in data and data["username"] != user.username:
            if data["username"] and await self.users.username_exists(data["username"], exclude_user_id=user.id):
                raise Conflict("That username is already taken.", code=ErrorCode.IDENTIFIER_TAKEN)
            user.username = data["username"]

        for field in ("display_name", "about", "avatar_url"):
            if field in data:
                setattr(user, field, data[field])

        await self.db.commit()
        # Include the owner as well as their active conversation peers.  The
        # owner can be signed in from several browsers, and every one of those
        # sessions needs to refresh its header/avatar immediately.
        audience = sorted({user.id, *await self.users.active_conversation_member_ids(user.id)})
        await manager.send_to_users(
            audience,
            event(
                EventType.USER_UPDATED,
                user=serialize_user(user, viewer_id=None).model_dump(by_alias=True, mode="json"),
            ),
        )
        return user

    async def update_settings(self, user: User, payload: UserSettingsUpdate) -> UserSettings:
        """Apply a partial settings update.

        `exclude_unset` matters here: the appearance panel PATCHes just the field
        that changed, and a naive `model_dump()` would send every other field as
        None and wipe the user's privacy preferences.
        """
        settings_row = await self.users.ensure_settings(user)
        for field, value in payload.model_dump(exclude_unset=True).items():
            setattr(settings_row, field, value)
        await self.db.commit()
        await manager.send_to_user(
            user.id,
            event(
                EventType.SETTINGS_UPDATED,
                settings=serialize_settings(user).model_dump(by_alias=True, mode="json"),
            ),
        )
        return settings_row
