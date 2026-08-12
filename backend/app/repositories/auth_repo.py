"""Data access for OTP codes and refresh tokens."""

from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import utcnow
from app.models import OtpCode, RefreshToken
from app.models.enums import OtpPurpose


class AuthRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    # --- OTP ---------------------------------------------------------------
    async def create_otp(
        self,
        *,
        identifier: str,
        code_hash: str,
        purpose: OtpPurpose,
        expires_at: datetime,
    ) -> OtpCode:
        otp = OtpCode(
            identifier=identifier,
            code_hash=code_hash,
            purpose=purpose,
            expires_at=expires_at,
        )
        self.db.add(otp)
        await self.db.flush()
        return otp

    async def latest_active_otp(self, identifier: str) -> OtpCode | None:
        """Most recent unconsumed code for an identifier.

        Ordered by id (ULID) rather than created_at: two codes requested inside
        the same clock tick would tie on the timestamp, whereas ULIDs never tie.
        """
        return await self.db.scalar(
            select(OtpCode)
            .where(OtpCode.identifier == identifier, OtpCode.consumed_at.is_(None))
            .order_by(OtpCode.id.desc())
            .limit(1)
        )

    async def count_recent_otps(self, identifier: str, *, within: timedelta) -> int:
        """Used for rate limiting: how many codes were issued recently."""
        since = utcnow() - within
        return (
            await self.db.scalar(
                select(func.count())
                .select_from(OtpCode)
                .where(OtpCode.identifier == identifier, OtpCode.created_at >= since)
            )
        ) or 0

    async def invalidate_outstanding_otps(self, identifier: str) -> None:
        """Consume any previous codes so only the newest one can be used."""
        await self.db.execute(
            update(OtpCode)
            .where(OtpCode.identifier == identifier, OtpCode.consumed_at.is_(None))
            .values(consumed_at=utcnow())
        )

    # --- Refresh tokens ----------------------------------------------------
    async def create_refresh_token(
        self,
        *,
        user_id: str,
        token_hash: str,
        expires_at: datetime,
        user_agent: str | None,
        rotated_from_id: str | None = None,
    ) -> RefreshToken:
        token = RefreshToken(
            user_id=user_id,
            token_hash=token_hash,
            expires_at=expires_at,
            user_agent=user_agent,
            rotated_from_id=rotated_from_id,
        )
        self.db.add(token)
        await self.db.flush()
        return token

    async def get_refresh_token(self, token_hash: str) -> RefreshToken | None:
        return await self.db.scalar(
            select(RefreshToken).where(RefreshToken.token_hash == token_hash)
        )

    async def revoke_refresh_token(self, token: RefreshToken) -> None:
        if token.revoked_at is None:
            token.revoked_at = utcnow()
        await self.db.flush()

    async def revoke_all_for_user(self, user_id: str) -> None:
        """Nuclear revoke, used when token reuse suggests a stolen session."""
        await self.db.execute(
            update(RefreshToken)
            .where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=utcnow())
        )

    async def find_descendants(self, token_id: str) -> list[RefreshToken]:
        """Tokens issued from a given token, for chain revocation."""
        return list(
            await self.db.scalars(
                select(RefreshToken).where(RefreshToken.rotated_from_id == token_id)
            )
        )
