"""Data access for users and their settings.

The repository layer contains *queries only* -- no business rules, no HTTP
concepts, no broadcasting. Services compose these, which keeps authorization
logic in one testable place and stops routers from growing ad-hoc SQL.
"""

from __future__ import annotations

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from app.models import Contact, User, UserSettings
from app.models.conversation import ConversationParticipant


class UserRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get(self, user_id: str) -> User | None:
        return await self.db.scalar(
            select(User).where(User.id == user_id).options(selectinload(User.settings))
        )

    async def get_many(self, user_ids: list[str]) -> list[User]:
        if not user_ids:
            return []
        result = await self.db.scalars(
            select(User).where(User.id.in_(user_ids)).options(selectinload(User.settings))
        )
        return list(result)

    async def get_by_identifier(self, identifier: str) -> User | None:
        """Look up by phone or username -- the two things a user can log in with."""
        return await self.db.scalar(
            select(User)
            .where(or_(User.phone == identifier, User.username == identifier))
            .options(selectinload(User.settings))
        )

    async def username_exists(self, username: str, *, exclude_user_id: str | None = None) -> bool:
        query = select(func.count()).select_from(User).where(User.username == username)
        if exclude_user_id:
            query = query.where(User.id != exclude_user_id)
        return bool(await self.db.scalar(query))

    async def create(self, *, phone: str | None, username: str | None, display_name: str) -> User:
        user = User(phone=phone, username=username, display_name=display_name)
        user.settings = UserSettings()
        self.db.add(user)
        await self.db.flush()
        return user

    async def search(
        self,
        *,
        query: str,
        viewer_id: str,
        limit: int = 20,
    ) -> list[User]:
        """Find users by username, display name or phone.

        Excludes the viewer themselves, and excludes anyone who has blocked the
        viewer -- a blocked user should not be discoverable by the person they
        blocked, otherwise blocking would be trivially circumvented by starting a
        fresh conversation.
        """
        # People conventionally paste either ``@username`` or a formatted phone
        # number. Search against our canonical values without making them edit
        # the text first. The registration layer still owns strict validation.
        raw_query = query.strip().lstrip("@").lower()
        compact_phone = "".join(char for char in raw_query if char.isdigit() or char == "+")
        term = f"%{raw_query}%"

        blocked_me = (
            select(Contact.owner_id)
            .where(Contact.contact_user_id == viewer_id, Contact.is_blocked.is_(True))
            .scalar_subquery()
        )

        statement = (
            select(User)
            .where(
                User.id != viewer_id,
                User.id.not_in(blocked_me),
                or_(
                    func.lower(User.username).like(term),
                    func.lower(User.display_name).like(term),
                    User.phone.like(f"%{compact_phone}%" if compact_phone else term),
                ),
            )
            .options(selectinload(User.settings))
            .order_by(User.display_name)
            .limit(limit)
        )
        return list(await self.db.scalars(statement))

    async def ensure_settings(self, user: User) -> UserSettings:
        if user.settings is None:
            user.settings = UserSettings()
            await self.db.flush()
        return user.settings

    async def active_conversation_member_ids(self, user_id: str) -> list[str]:
        """Return active peers who share a conversation with this user."""
        owner = aliased(ConversationParticipant)
        member = aliased(ConversationParticipant)
        statement = (
            select(member.user_id)
            .join(owner, owner.conversation_id == member.conversation_id)
            .where(
                owner.user_id == user_id,
                owner.left_at.is_(None),
                member.left_at.is_(None),
            )
            .distinct()
        )
        return list(await self.db.scalars(statement))
