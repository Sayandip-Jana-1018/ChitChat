"""User profile and preference rules."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import Conflict, ErrorCode, NotFound
from app.models import User, UserSettings
from app.repositories.user_repo import UserRepository
from app.schemas.user import UserSettingsUpdate, UserUpdate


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

        if "username" in data and data["username"] and data["username"] != user.username:
            if await self.users.username_exists(data["username"], exclude_user_id=user.id):
                raise Conflict("That username is already taken.", code=ErrorCode.IDENTIFIER_TAKEN)
            user.username = data["username"]

        for field in ("display_name", "about", "avatar_url"):
            if field in data:
                setattr(user, field, data[field])

        await self.db.commit()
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
        return settings_row
