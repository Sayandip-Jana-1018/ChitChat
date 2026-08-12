"""Token minting/verification, OTP hashing and WebSocket handshake tickets.

Design notes worth defending:

* **Access vs refresh.** Access tokens are short-lived JWTs held in memory by the
  frontend; refresh tokens are opaque random strings stored as an httpOnly
  cookie and, server-side, only as a SHA-256 hash. A stolen database therefore
  cannot be used to mint sessions.
* **Why not JWT for refresh?** A JWT refresh token cannot be revoked without a
  server-side list anyway, so the list *is* the token: an opaque secret keyed to
  a `refresh_tokens` row supports rotation, reuse detection and remote logout.
* **OTP codes** are hashed with a pepper before storage, exactly like passwords,
  even though delivery is mocked. Storing them in plaintext would be the kind of
  detail that is easy to overlook and impossible to defend.
* **WebSocket tickets** exist because browsers cannot attach an Authorization
  header to a `WebSocket` handshake. Putting the access token in the query string
  would leak a reusable credential into proxy logs and browser history, so `/ws`
  accepts a single-use ticket valid for seconds instead.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta
from typing import Any, Literal

import jwt

from app.core.config import settings
from app.core.errors import ErrorCode, Unauthorized
from app.core.utils import utcnow

TokenType = Literal["access", "ws_ticket"]


# --------------------------------------------------------------------------
# JWTs (access tokens + websocket tickets)
# --------------------------------------------------------------------------
def _encode(payload: dict[str, Any]) -> str:
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def create_access_token(user_id: str, *, expires_in: timedelta | None = None) -> str:
    now = utcnow()
    expiry = now + (expires_in or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES))
    return _encode(
        {
            "sub": user_id,
            "type": "access",
            "iat": int(now.timestamp()),
            "exp": int(expiry.timestamp()),
            # A per-token id, so a specific token can be identified in logs
            # without logging the token itself.
            "jti": secrets.token_hex(8),
        }
    )


def create_ws_ticket(user_id: str) -> str:
    """Mint a very short-lived, single-purpose token for the /ws handshake."""
    now = utcnow()
    expiry = now + timedelta(seconds=settings.WS_TICKET_EXPIRE_SECONDS)
    return _encode(
        {
            "sub": user_id,
            "type": "ws_ticket",
            "iat": int(now.timestamp()),
            "exp": int(expiry.timestamp()),
            "jti": secrets.token_hex(8),
        }
    )


def decode_token(token: str, *, expected_type: TokenType) -> dict[str, Any]:
    """Decode and validate a JWT, raising a typed 401 on any problem.

    `expected_type` is enforced so a websocket ticket can never be replayed as an
    API access token (token confusion), even though both are signed with the same
    key.
    """
    try:
        payload = jwt.decode(
            token,
            settings.JWT_SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM],
            options={"require": ["exp", "sub", "type"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise Unauthorized("Token has expired.", code=ErrorCode.TOKEN_EXPIRED) from exc
    except jwt.InvalidTokenError as exc:
        raise Unauthorized("Token is invalid.", code=ErrorCode.TOKEN_INVALID) from exc

    if payload.get("type") != expected_type:
        raise Unauthorized("Token is not valid for this operation.", code=ErrorCode.TOKEN_INVALID)
    return payload


# --------------------------------------------------------------------------
# Refresh tokens (opaque + hashed at rest)
# --------------------------------------------------------------------------
def generate_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def hash_token(token: str) -> str:
    """Hash a bearer-style secret for storage.

    Plain SHA-256 (not bcrypt) is correct here: the input is 384 bits of CSPRNG
    output, so it is not brute-forceable and there is nothing for a slow KDF to
    protect against -- while a fast hash keeps token lookup a cheap indexed query.
    """
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def refresh_token_expiry() -> datetime:
    return utcnow() + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)


# --------------------------------------------------------------------------
# OTP codes
# --------------------------------------------------------------------------
def generate_otp_code() -> str:
    """Return the OTP to 'send'.

    In development `DEV_FIXED_OTP` makes the flow demoable without an SMS
    gateway; unset it and real random codes are generated instead. The rest of
    the pipeline (hashing, expiry, attempt limits, single use) is identical
    either way, so nothing about the flow is special-cased for the mock.
    """
    if settings.DEV_FIXED_OTP:
        return settings.DEV_FIXED_OTP
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_otp_code(code: str) -> str:
    """Peppered hash of an OTP code. HMAC keyed with a server-side secret."""
    return hmac.new(
        settings.OTP_PEPPER.encode("utf-8"), code.encode("utf-8"), hashlib.sha256
    ).hexdigest()


def verify_otp_code(code: str, code_hash: str) -> bool:
    """Constant-time comparison, so timing cannot be used to guess digits."""
    return hmac.compare_digest(hash_otp_code(code), code_hash)


def otp_expiry() -> datetime:
    return utcnow() + timedelta(minutes=settings.OTP_EXPIRE_MINUTES)
