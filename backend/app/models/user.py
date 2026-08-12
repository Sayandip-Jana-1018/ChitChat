"""User identity and per-user preferences."""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, Timestamped, ULIDPrimaryKey
from app.db.types import str_enum
from app.models.enums import ThemeMode

if TYPE_CHECKING:
    from app.models.contact import Contact
    from app.models.conversation import ConversationParticipant


class User(Base, ULIDPrimaryKey, Timestamped):
    """A registered account.

    Identified by phone number and/or username -- at least one is required, which
    is enforced by a table-level CHECK so a half-registered row cannot exist.
    There is deliberately **no password column**: authentication is OTP-only
    (see `OtpCode`), matching Signal's phone-first model.
    """

    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(
            "phone IS NOT NULL OR username IS NOT NULL",
            name="identifier_present",
        ),
    )

    phone: Mapped[str | None] = mapped_column(String(32), unique=True, index=True)
    username: Mapped[str | None] = mapped_column(String(32), unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(64))
    about: Mapped[str | None] = mapped_column(String(160))
    avatar_url: Mapped[str | None] = mapped_column(String(512))

    # Set when a user's *last* socket disconnects, so "last seen" is a real
    # observation rather than a mocked value. NULL means "never connected".
    last_seen_at: Mapped[datetime | None] = mapped_column()

    settings: Mapped[UserSettings] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
        uselist=False,
        lazy="selectin",
    )
    participations: Mapped[list[ConversationParticipant]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )
    contacts: Mapped[list[Contact]] = relationship(
        back_populates="owner",
        foreign_keys="Contact.owner_id",
        cascade="all, delete-orphan",
    )


class UserSettings(Base, ULIDPrimaryKey, Timestamped):
    """Appearance + privacy + notification preferences, one row per user.

    Kept in its own table rather than as columns on `users` so preference reads
    and writes (which happen on every theme tweak) never touch the identity row,
    and so the privacy flags have an obvious single home. The unique FK enforces
    the 1:1 relationship.
    """

    __tablename__ = "user_settings"

    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), unique=True, index=True
    )

    # --- Appearance (drives the CSS custom-property theme engine) ---------
    accent_hex: Mapped[str] = mapped_column(String(7), default="#3A6FF7")
    accent_name: Mapped[str] = mapped_column(String(32), default="Cobalt")
    theme_mode: Mapped[ThemeMode] = mapped_column(str_enum(ThemeMode), default=ThemeMode.SYSTEM)
    reduce_motion: Mapped[bool] = mapped_column(Boolean, default=False)

    # --- Privacy (these actually gate behaviour, they are not decorative) --
    # read_receipts_enabled=False still tracks reads locally for unread counts,
    # but suppresses outbound read receipts to other users.
    read_receipts_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    last_seen_visible: Mapped[bool] = mapped_column(Boolean, default=True)
    typing_indicators_enabled: Mapped[bool] = mapped_column(Boolean, default=True)

    # --- Notifications ----------------------------------------------------
    notification_sound: Mapped[bool] = mapped_column(Boolean, default=True)
    notification_toasts: Mapped[bool] = mapped_column(Boolean, default=True)

    user: Mapped[User] = relationship(back_populates="settings")
