"""Authentication artefacts: one-time codes and refresh-token records."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, Timestamped, ULIDPrimaryKey
from app.db.types import str_enum
from app.models.enums import OtpPurpose


class OtpCode(Base, ULIDPrimaryKey, Timestamped):
    """A one-time code issued for registration or login.

    SMS delivery is mocked for this assignment, but the record is modelled as if
    it were real: the code is stored only as a salted hash, it expires, it is
    single-use (`consumed_at`), and repeated wrong guesses are counted so the
    service can lock the code out after `OTP_MAX_ATTEMPTS`.
    """

    __tablename__ = "otp_codes"
    __table_args__ = (Index("ix_otp_codes_identifier_purpose", "identifier", "purpose"),)

    # Phone or username the code was sent to. Not an FK: a registration code is
    # issued before the user row exists.
    identifier: Mapped[str] = mapped_column(String(64), index=True)
    code_hash: Mapped[str] = mapped_column(String(64))
    purpose: Mapped[OtpPurpose] = mapped_column(str_enum(OtpPurpose))
    expires_at: Mapped[datetime] = mapped_column()
    consumed_at: Mapped[datetime | None] = mapped_column()
    attempts: Mapped[int] = mapped_column(Integer, default=0)


class RefreshToken(Base, ULIDPrimaryKey, Timestamped):
    """A long-lived session, stored hashed and rotated on every use.

    Rotation with reuse detection: refreshing revokes the presented token and
    issues a replacement that records `rotated_from_id`. If a token that was
    already rotated is presented again, that indicates theft or replay, and the
    service revokes the whole chain rather than honouring it.
    """

    __tablename__ = "refresh_tokens"

    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column()
    revoked_at: Mapped[datetime | None] = mapped_column()
    user_agent: Mapped[str | None] = mapped_column(String(256))
    rotated_from_id: Mapped[str | None] = mapped_column(
        ForeignKey("refresh_tokens.id", ondelete="SET NULL")
    )
