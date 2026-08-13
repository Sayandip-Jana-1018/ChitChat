"""Contact and blocking routes."""

from __future__ import annotations

from fastapi import APIRouter, status

from app.core.deps import CurrentUser, DbSession
from app.schemas.common import OkResponse
from app.schemas.contact import ContactCreate, ContactRead, ContactUpdate
from app.services.contact_service import ContactService

router = APIRouter(prefix="/contacts", tags=["contacts"])


@router.get("", response_model=list[ContactRead], summary="List saved contacts")
async def list_contacts(user: CurrentUser, db: DbSession) -> list[ContactRead]:
    return await ContactService(db).list_contacts(user.id)


@router.post(
    "",
    response_model=ContactRead,
    status_code=status.HTTP_201_CREATED,
    summary="Save a registered user as a contact",
)
async def add_contact(
    payload: ContactCreate, user: CurrentUser, db: DbSession
) -> ContactRead:
    return await ContactService(db).add_contact(
        owner_id=user.id, user_id=payload.user_id, nickname=payload.nickname
    )


@router.patch(
    "/{contact_id}",
    response_model=ContactRead,
    summary="Rename a saved contact for yourself",
)
async def update_contact(
    contact_id: str, payload: ContactUpdate, user: CurrentUser, db: DbSession
) -> ContactRead:
    """A nickname is private address-book data; it never changes their profile."""
    return await ContactService(db).update_contact(
        owner_id=user.id, contact_id=contact_id, nickname=payload.nickname
    )


@router.delete("/{contact_id}", response_model=OkResponse, summary="Remove a contact")
async def remove_contact(contact_id: str, user: CurrentUser, db: DbSession) -> OkResponse:
    await ContactService(db).remove_contact(owner_id=user.id, contact_id=contact_id)
    return OkResponse()


@router.post(
    "/{user_id}/block",
    response_model=ContactRead,
    summary="Block a user (enforced in the send path, search and presence)",
)
async def block_user(user_id: str, user: CurrentUser, db: DbSession) -> ContactRead:
    return await ContactService(db).set_blocked(
        owner_id=user.id, user_id=user_id, blocked=True
    )


@router.delete(
    "/{user_id}/block",
    response_model=ContactRead,
    summary="Unblock a user",
)
async def unblock_user(user_id: str, user: CurrentUser, db: DbSession) -> ContactRead:
    return await ContactService(db).set_blocked(
        owner_id=user.id, user_id=user_id, blocked=False
    )
