"""Data access for the contact graph and block relationships."""

from __future__ import annotations

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import Contact, User


class ContactRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def list_for_owner(self, owner_id: str, *, include_blocked: bool = True) -> list[Contact]:
        statement = (
            select(Contact)
            .where(Contact.owner_id == owner_id)
            .options(selectinload(Contact.contact_user).selectinload(User.settings))
            .join(User, User.id == Contact.contact_user_id)
            .order_by(User.display_name)
        )
        if not include_blocked:
            statement = statement.where(Contact.is_blocked.is_(False))
        return list(await self.db.scalars(statement))

    async def get(self, owner_id: str, contact_user_id: str) -> Contact | None:
        return await self.db.scalar(
            select(Contact)
            .where(Contact.owner_id == owner_id, Contact.contact_user_id == contact_user_id)
            .options(selectinload(Contact.contact_user).selectinload(User.settings))
        )

    async def get_by_id(self, contact_id: str, owner_id: str) -> Contact | None:
        return await self.db.scalar(
            select(Contact)
            .where(Contact.id == contact_id, Contact.owner_id == owner_id)
            .options(selectinload(Contact.contact_user).selectinload(User.settings))
        )

    async def create(
        self, *, owner_id: str, contact_user_id: str, nickname: str | None = None
    ) -> Contact:
        contact = Contact(
            owner_id=owner_id, contact_user_id=contact_user_id, nickname=nickname
        )
        self.db.add(contact)
        await self.db.flush()
        return contact

    async def upsert(self, *, owner_id: str, contact_user_id: str) -> Contact:
        """Fetch or create the row, so blocking a non-contact works.

        Blocking someone you never saved is a normal thing to want to do, and it
        must not require the UI to add them as a contact first.
        """
        existing = await self.get(owner_id, contact_user_id)
        if existing is not None:
            return existing
        return await self.create(owner_id=owner_id, contact_user_id=contact_user_id)

    async def is_blocked_between(self, user_a: str, user_b: str) -> tuple[bool, bool]:
        """Return (a_blocked_b, b_blocked_a) in a single query.

        Both directions matter and they mean different things to the caller: if I
        blocked you, my UI shows "Unblock to send"; if you blocked me, my send is
        rejected without telling me you blocked me.
        """
        rows = list(
            await self.db.scalars(
                select(Contact).where(
                    Contact.is_blocked.is_(True),
                    or_(
                        (Contact.owner_id == user_a) & (Contact.contact_user_id == user_b),
                        (Contact.owner_id == user_b) & (Contact.contact_user_id == user_a),
                    ),
                )
            )
        )
        a_blocked_b = any(row.owner_id == user_a for row in rows)
        b_blocked_a = any(row.owner_id == user_b for row in rows)
        return a_blocked_b, b_blocked_a

    async def blocked_user_ids(self, owner_id: str) -> set[str]:
        return set(
            await self.db.scalars(
                select(Contact.contact_user_id).where(
                    Contact.owner_id == owner_id, Contact.is_blocked.is_(True)
                )
            )
        )

    async def users_who_blocked(self, user_id: str) -> set[str]:
        return set(
            await self.db.scalars(
                select(Contact.owner_id).where(
                    Contact.contact_user_id == user_id, Contact.is_blocked.is_(True)
                )
            )
        )
