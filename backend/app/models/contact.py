"""The contact graph, including blocking."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, Timestamped, ULIDPrimaryKey

if TYPE_CHECKING:
    from app.models.user import User


class Contact(Base, ULIDPrimaryKey, Timestamped):
    """A directed owner -> contact relationship.

    Directed rather than symmetric because both saving someone and blocking
    someone are one-sided acts: Alice blocking Bob must not create or mutate any
    row Bob owns. `is_blocked` is enforced in the send path (a direct message is
    rejected in both directions when a block exists) and also suppresses
    presence/typing broadcasts and hides the blocked user from search -- it is a
    real gate, not a stored flag nobody reads.
    """

    __tablename__ = "contacts"
    __table_args__ = (
        UniqueConstraint("owner_id", "contact_user_id"),
        # Prevent a user adding or blocking themselves.
        CheckConstraint("owner_id <> contact_user_id", name="no_self_contact"),
    )

    owner_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    contact_user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    # Optional local alias, shown instead of the contact's own display_name.
    nickname: Mapped[str | None] = mapped_column(String(64))
    is_blocked: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    blocked_at: Mapped[datetime | None] = mapped_column()

    owner: Mapped[User] = relationship(
        back_populates="contacts", foreign_keys=[owner_id]
    )
    contact_user: Mapped[User] = relationship(foreign_keys=[contact_user_id])
