"""Authentication business rules: OTP issue/verify, session issue/rotate/revoke."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.errors import (
    BadRequest,
    Conflict,
    ErrorCode,
    NotFound,
    TooManyRequests,
    Unauthorized,
)
from app.core.security import (
    create_access_token,
    generate_otp_code,
    generate_refresh_token,
    hash_otp_code,
    hash_token,
    otp_expiry,
    refresh_token_expiry,
    verify_otp_code,
)
from app.core.utils import utcnow
from app.models import RefreshToken, User
from app.models.enums import OtpPurpose
from app.repositories.auth_repo import AuthRepository
from app.repositories.user_repo import UserRepository
from app.schemas.auth import OtpRequest, OtpRequestResult, OtpVerify
from app.schemas.user import normalize_username

# A user may request at most this many codes per identifier per window. Prevents
# using the endpoint to spam an SMS gateway (or, here, to enumerate accounts).
OTP_RATE_LIMIT_WINDOW = timedelta(minutes=15)
OTP_RATE_LIMIT_MAX = 5

# Placeholder display name for accounts created by OTP verification; the
# onboarding step replaces it. Stored rather than left null because
# `display_name` is NOT NULL -- an account should never be able to exist
# without something renderable.
PENDING_DISPLAY_NAME = "New user"


@dataclass(slots=True)
class IssuedSession:
    """An authenticated session: an access token plus the raw refresh secret.

    The raw refresh token exists only in this object and the Set-Cookie header --
    the database stores only its hash.
    """

    user: User
    access_token: str
    refresh_token: str
    expires_in_seconds: int
    needs_profile: bool


class AuthService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.users = UserRepository(db)
        self.auth = AuthRepository(db)

    # ------------------------------------------------------------------
    # OTP
    # ------------------------------------------------------------------
    async def request_otp(self, payload: OtpRequest) -> OtpRequestResult:
        identifier = payload.identifier
        existing = await self.users.get_by_identifier(identifier)

        # Sign in and sign up are different promises, so they fail differently.
        #
        # Previously both screens sent the same request and `verify_otp` created an
        # account whenever the identifier was unknown. A mistyped username on the
        # login screen therefore did not fail -- it silently registered a new blank
        # account and dropped the user into onboarding, which reads exactly like
        # "the app lost my profile".
        if payload.intent == "login" and existing is None:
            raise NotFound(
                "No account found with that username. Create one to get started.",
                code=ErrorCode.USER_NOT_FOUND,
            )
        if payload.intent == "register" and existing is not None:
            raise Conflict(
                "That username is already taken. Sign in instead.",
                code=ErrorCode.IDENTIFIER_TAKEN,
            )

        # The purpose is recorded on the OTP row and is what authorises account
        # creation at verify time -- so a LOGIN code can never mint an account.
        #
        # Note this deliberately trades a little account-enumeration resistance for
        # a comprehensible sign-in flow. That is the right trade for a closed demo
        # system where the alternative is silently creating junk accounts; a public
        # deployment would return an identical response either way and surface the
        # distinction only after verification.
        purpose = OtpPurpose.LOGIN if existing else OtpPurpose.REGISTER

        recent = await self.auth.count_recent_otps(identifier, within=OTP_RATE_LIMIT_WINDOW)
        if recent >= OTP_RATE_LIMIT_MAX:
            raise TooManyRequests(
                "Too many verification codes requested. Try again in a few minutes.",
                code=ErrorCode.OTP_RATE_LIMITED,
            )

        # Only the newest code should ever be valid.
        await self.auth.invalidate_outstanding_otps(identifier)

        code = generate_otp_code()
        await self.auth.create_otp(
            identifier=identifier,
            code_hash=hash_otp_code(code),
            purpose=purpose,
            expires_at=otp_expiry(),
        )
        await self.db.commit()

        return OtpRequestResult(
            identifier=identifier,
            purpose=purpose,
            expires_in_seconds=settings.OTP_EXPIRE_MINUTES * 60,
            # NEVER unconditional.
            #
            # This exists so the demo is usable without an SMS gateway: when
            # DEV_FIXED_OTP is configured the code is a known constant anyway, so
            # echoing it back reveals nothing. With DEV_FIXED_OTP empty -- which is
            # exactly the production configuration -- `generate_otp_code()` returns
            # a random code, and returning it here would hand the caller the
            # credential they just asked to have sent to somebody else. That is a
            # complete authentication bypass, and it passes the production config
            # gate unnoticed because DEV_FIXED_OTP genuinely is unset.
            dev_code=code if settings.DEV_FIXED_OTP else None,
            is_new_user=existing is None,
        )

    async def verify_otp(self, payload: OtpVerify, *, user_agent: str | None) -> IssuedSession:
        identifier = payload.identifier
        otp = await self.auth.latest_active_otp(identifier)
        if otp is None:
            raise BadRequest("No active verification code. Request a new one.", code=ErrorCode.OTP_INVALID)

        if otp.expires_at <= utcnow():
            otp.consumed_at = utcnow()
            await self.db.commit()
            raise BadRequest("This code has expired. Request a new one.", code=ErrorCode.OTP_EXPIRED)

        if otp.attempts >= settings.OTP_MAX_ATTEMPTS:
            otp.consumed_at = utcnow()
            await self.db.commit()
            raise BadRequest(
                "Too many incorrect attempts. Request a new code.",
                code=ErrorCode.OTP_ATTEMPTS_EXCEEDED,
            )

        if not verify_otp_code(payload.code, otp.code_hash):
            # Count the failure *and persist it* before returning, otherwise the
            # attempt limit could be bypassed by simply retrying.
            otp.attempts += 1
            await self.db.commit()
            raise BadRequest("That code is not correct.", code=ErrorCode.OTP_INVALID)

        otp.consumed_at = utcnow()

        user = await self.users.get_by_identifier(identifier)
        if user is None:
            # Only a code issued by the *register* flow may create an account. A
            # LOGIN-purpose code reaching this branch means the account was deleted
            # between requesting and verifying; creating a blank replacement would
            # be indistinguishable, to the user, from having lost their profile.
            if otp.purpose is not OtpPurpose.REGISTER:
                raise NotFound(
                    "No account found with that username. Create one to get started.",
                    code=ErrorCode.USER_NOT_FOUND,
                )
            user = await self.users.create(
                phone=payload.phone,
                username=payload.username,
                display_name=PENDING_DISPLAY_NAME,
            )

        session = await self._issue_session(user, user_agent=user_agent)
        await self.db.commit()
        return session

    # ------------------------------------------------------------------
    # Sessions
    # ------------------------------------------------------------------
    async def _issue_session(
        self,
        user: User,
        *,
        user_agent: str | None,
        rotated_from_id: str | None = None,
    ) -> IssuedSession:
        raw_refresh = generate_refresh_token()
        await self.auth.create_refresh_token(
            user_id=user.id,
            token_hash=hash_token(raw_refresh),
            expires_at=refresh_token_expiry(),
            user_agent=user_agent,
            rotated_from_id=rotated_from_id,
        )
        return IssuedSession(
            user=user,
            access_token=create_access_token(user.id),
            refresh_token=raw_refresh,
            expires_in_seconds=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
            needs_profile=user.display_name == PENDING_DISPLAY_NAME,
        )

    async def refresh_session(self, raw_token: str, *, user_agent: str | None) -> IssuedSession:
        """Exchange a refresh token for a new pair, rotating the old one.

        Reuse detection: if the presented token was already revoked, it means
        either a replay or a stolen cookie being used after the legitimate client
        already rotated. Either way the safe response is to revoke every session
        for that user and force a fresh login, rather than silently issuing a new
        token to a possible attacker.
        """
        token = await self.auth.get_refresh_token(hash_token(raw_token))
        if token is None:
            raise Unauthorized("Session is not valid.", code=ErrorCode.TOKEN_INVALID)

        if token.revoked_at is not None:
            await self.auth.revoke_all_for_user(token.user_id)
            await self.db.commit()
            raise Unauthorized(
                "Session was already used and has been revoked. Please sign in again.",
                code=ErrorCode.REFRESH_TOKEN_REUSED,
            )

        if token.expires_at <= utcnow():
            await self.auth.revoke_refresh_token(token)
            await self.db.commit()
            raise Unauthorized("Session has expired.", code=ErrorCode.TOKEN_EXPIRED)

        user = await self.users.get(token.user_id)
        if user is None:
            raise Unauthorized("Account no longer exists.", code=ErrorCode.USER_NOT_FOUND)

        await self.auth.revoke_refresh_token(token)
        session = await self._issue_session(user, user_agent=user_agent, rotated_from_id=token.id)
        await self.db.commit()
        return session

    async def logout(self, raw_token: str | None) -> None:
        """Revoke the presented session. Idempotent by design.

        Logging out with a missing or unknown cookie is a success, not an error:
        the caller's intent (no active session) is satisfied either way, and
        returning 401 here would leave clients unable to clear a bad cookie.
        """
        if not raw_token:
            return
        token: RefreshToken | None = await self.auth.get_refresh_token(hash_token(raw_token))
        if token is not None:
            await self.auth.revoke_refresh_token(token)
            await self.db.commit()

    # ------------------------------------------------------------------
    # Onboarding
    # ------------------------------------------------------------------
    async def complete_profile(
        self,
        user: User,
        *,
        display_name: str,
        username: str | None,
        about: str | None,
        avatar_url: str | None,
    ) -> User:
        if username:
            candidate = normalize_username(username)
            if candidate != user.username and await self.users.username_exists(
                candidate, exclude_user_id=user.id
            ):
                raise Conflict("That username is already taken.", code=ErrorCode.IDENTIFIER_TAKEN)
            user.username = candidate

        if user.phone is None and user.username is None:
            raise BadRequest(
                "An account needs a phone number or a username.",
                code=ErrorCode.IDENTIFIER_REQUIRED,
            )

        user.display_name = display_name
        user.about = about
        if avatar_url is not None:
            user.avatar_url = avatar_url

        await self.users.ensure_settings(user)
        await self.db.commit()
        return user
