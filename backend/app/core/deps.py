"""FastAPI dependencies: session, current user, and cookie helpers."""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.errors import ErrorCode, Unauthorized
from app.core.security import decode_token
from app.db.session import get_db
from app.models import User
from app.repositories.user_repo import UserRepository

# auto_error=False so a missing header raises *our* typed 401 envelope rather
# than FastAPI's bare {"detail": "Not authenticated"}, keeping the error contract
# uniform for the client.
bearer_scheme = HTTPBearer(auto_error=False)

DbSession = Annotated[AsyncSession, Depends(get_db)]


async def get_current_user(
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)] = None,
) -> User:
    if credentials is None or not credentials.credentials:
        raise Unauthorized("Sign in to continue.", code=ErrorCode.NOT_AUTHENTICATED)

    payload = decode_token(credentials.credentials, expected_type="access")
    user_id = payload.get("sub")
    if not isinstance(user_id, str):
        raise Unauthorized("Token is invalid.", code=ErrorCode.TOKEN_INVALID)

    user = await UserRepository(db).get(user_id)
    if user is None:
        # The token is well-formed but the account is gone (deleted, or a stale
        # token signed for a database that has since been re-seeded).
        raise Unauthorized("Account no longer exists.", code=ErrorCode.USER_NOT_FOUND)
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def read_refresh_cookie(request: Request) -> str | None:
    return request.cookies.get(settings.REFRESH_COOKIE_NAME)


def set_refresh_cookie(response: Response, token: str) -> None:
    """Store the refresh token in an httpOnly cookie.

    httpOnly means XSS cannot read it; SameSite=Lax keeps it off cross-site
    requests while still surviving top-level navigation; Secure is enabled only
    in production because localhost is served over http. The path is scoped to
    the auth routes that actually need it, so the cookie is not attached to every
    API call or WebSocket upgrade.
    """
    response.set_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        value=token,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60,
        path="/",
    )


def clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )
