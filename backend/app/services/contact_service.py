"""Contact and blocking rules."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import BadRequest, Conflict, ErrorCode, NotFound
from app.core.utils import utcnow
from app.models import Contact
from app.repositories.contact_repo import ContactRepository
from app.repositories.user_repo import UserRepository
from app.schemas.contact import ContactRead
from app.services.serializers import serialize_user


class ContactService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.contacts = ContactRepository(db)
        self.users = UserRepository(db)

    def serialize(self, contact: Contact, *, viewer_id: str) -> ContactRead:
        return ContactRead(
            id=contact.id,
            user=serialize_user(contact.contact_user, viewer_id=viewer_id),
            nickname=contact.nickname,
            is_blocked=contact.is_blocked,
            blocked_at=contact.blocked_at,
            created_at=contact.created_at,
        )

    async def list_contacts(self, owner_id: str) -> list[ContactRead]:
        rows = await self.contacts.list_for_owner(owner_id)
        return [self.serialize(row, viewer_id=owner_id) for row in rows]

    async def add_contact(
        self, *, owner_id: str, user_id: str, nickname: str | None
    ) -> ContactRead:
        if user_id == owner_id:
            raise BadRequest("You cannot add yourself as a contact.")

        target = await self.users.get(user_id)
        if target is None:
            raise NotFound("No such user.", code=ErrorCode.USER_NOT_FOUND)

        existing = await self.contacts.get(owner_id, user_id)
        if existing is not None and not existing.is_blocked:
            raise Conflict("This person is already in your contacts.")

        if existing is not None:
            # Re-adding someone you had blocked implicitly unblocks them.
            existing.is_blocked = False
            existing.blocked_at = None
            existing.nickname = nickname
            contact = existing
        else:
            contact = await self.contacts.create(
                owner_id=owner_id, contact_user_id=user_id, nickname=nickname
            )

        await self.db.commit()
        refreshed = await self.contacts.get(owner_id, user_id)
        return self.serialize(refreshed or contact, viewer_id=owner_id)

    async def remove_contact(self, *, owner_id: str, contact_id: str) -> None:
        contact = await self.contacts.get_by_id(contact_id, owner_id)
        if contact is None:
            raise NotFound("Contact not found.")
        await self.db.delete(contact)
        await self.db.commit()

    async def update_contact(
        self, *, owner_id: str, contact_id: str, nickname: str | None
    ) -> ContactRead:
        """Update local address-book metadata without touching the other account."""
        contact = await self.contacts.get_by_id(contact_id, owner_id)
        if contact is None:
            raise NotFound("Contact not found.")

        cleaned = nickname.strip() if nickname else None
        contact.nickname = cleaned or None
        await self.db.commit()
        refreshed = await self.contacts.get_by_id(contact_id, owner_id)
        return self.serialize(refreshed or contact, viewer_id=owner_id)

    async def set_blocked(self, *, owner_id: str, user_id: str, blocked: bool) -> ContactRead:
        """Block or unblock a user.

        Creates the contact row if it does not exist, so you can block someone you
        never saved. The flag is enforced in MessageService.send() and in user
        search -- see `assert_can_message` below.
        """
        if user_id == owner_id:
            raise BadRequest("You cannot block yourself.")

        target = await self.users.get(user_id)
        if target is None:
            raise NotFound("No such user.", code=ErrorCode.USER_NOT_FOUND)

        contact = await self.contacts.upsert(owner_id=owner_id, contact_user_id=user_id)
        contact.is_blocked = blocked
        contact.blocked_at = utcnow() if blocked else None
        await self.db.commit()

        refreshed = await self.contacts.get(owner_id, user_id)
        return self.serialize(refreshed or contact, viewer_id=owner_id)

    async def assert_can_message(self, *, sender_id: str, recipient_id: str) -> None:
        """Gate direct messaging on the block relationship.

        Two distinct failures, deliberately:

        * I blocked them -> 409 YOU_BLOCKED_RECIPIENT. The UI turns this into an
          "Unblock to send" banner in the composer, which is Signal's behaviour.
        * They blocked me -> 403 BLOCKED_BY_RECIPIENT with deliberately vague
          wording. Confirming "this person blocked you" would leak their action;
          Signal silently drops such messages, and a generic failure is the closest
          honest equivalent for an app that has to return *something*.
        """
        i_blocked_them, they_blocked_me = await self.contacts.is_blocked_between(
            sender_id, recipient_id
        )
        if i_blocked_them:
            raise Conflict(
                "You have blocked this person. Unblock them to send a message.",
                code=ErrorCode.YOU_BLOCKED_RECIPIENT,
            )
        if they_blocked_me:
            raise BadRequest(
                "This message could not be delivered.",
                code=ErrorCode.BLOCKED_BY_RECIPIENT,
                status_code=403,
            )
