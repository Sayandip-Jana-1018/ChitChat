"""Authentication routes.

Routers stay thin on purpose: they translate HTTP <-> schemas, set cookies, and
delegate every decision to `AuthService`. That separation is what makes the rules
testable without spinning up an HTTP client, and keeps the OTP/rotation logic in
one place instead of spread across endpoints.
"""

from __future__ import annotations

from fastapi import APIRouter, Request, Response, status

from app.core.config import settings
from app.core.deps import (
    CurrentUser,
    DbSession,
    clear_refresh_cookie,
    read_refresh_cookie,
    set_refresh_cookie,
)
from app.core.security import create_ws_ticket
from app.schemas.auth import (
    CompleteProfileRequest,
    OtpRequest,
    OtpRequestResult,
    OtpVerify,
    SessionResponse,
    WsTicketResponse,
)
from app.schemas.common import OkResponse
from app.schemas.user import UserMe
from app.services.auth_service import AuthService, IssuedSession
from app.services.serializers import serialize_me

router = APIRouter(prefix="/auth", tags=["auth"])


def _session_response(response: Response, issued: IssuedSession) -> SessionResponse:
    set_refresh_cookie(response, issued.refresh_token)
    return SessionResponse(
        access_token=issued.access_token,
        expires_in_seconds=issued.expires_in_seconds,
        user=serialize_me(issued.user),
        needs_profile=issued.needs_profile,
    )


@router.post(
    "/request-otp",
    response_model=OtpRequestResult,
    summary="Send a one-time code (mocked: no SMS is sent)",
)
async def request_otp(payload: OtpRequest, db: DbSession) -> OtpRequestResult:
    return await AuthService(db).request_otp(payload)


@router.post(
    "/verify-otp",
    response_model=SessionResponse,
    summary="Verify a code and start a session, creating the account if new",
)
async def verify_otp(
    payload: OtpVerify,
    response: Response,
    request: Request,
    db: DbSession,
) -> SessionResponse:
    issued = await AuthService(db).verify_otp(
        payload, user_agent=request.headers.get("user-agent")
    )
    return _session_response(response, issued)


@router.post(
    "/refresh",
    response_model=SessionResponse,
    summary="Rotate the refresh cookie and issue a new access token",
)
async def refresh(request: Request, response: Response, db: DbSession) -> SessionResponse:
    issued = await AuthService(db).refresh_session(
        read_refresh_cookie(request) or "",
        user_agent=request.headers.get("user-agent"),
    )
    return _session_response(response, issued)


@router.post("/logout", response_model=OkResponse, summary="Revoke the current session")
async def logout(request: Request, response: Response, db: DbSession) -> OkResponse:
    await AuthService(db).logout(read_refresh_cookie(request))
    clear_refresh_cookie(response)
    return OkResponse()


@router.post(
    "/complete-profile",
    response_model=UserMe,
    status_code=status.HTTP_200_OK,
    summary="Finish onboarding: display name, optional username and avatar",
)
async def complete_profile(
    payload: CompleteProfileRequest,
    user: CurrentUser,
    db: DbSession,
) -> UserMe:
    updated = await AuthService(db).complete_profile(
        user,
        display_name=payload.display_name,
        username=payload.username,
        about=payload.about,
        avatar_url=payload.avatar_url,
    )
    return serialize_me(updated)


@router.post(
    "/ws-ticket",
    response_model=WsTicketResponse,
    summary="Mint a single-use, seconds-long ticket for the WebSocket handshake",
)
async def ws_ticket(user: CurrentUser) -> WsTicketResponse:
    """Browsers cannot set headers on a WebSocket handshake.

    Rather than putting a long-lived access token in the query string (where it
    would land in proxy logs and browser history), the client exchanges its
    Authorization header for a ticket that is only valid for a few seconds and is
    consumed on first use.
    """
    return WsTicketResponse(
        ticket=create_ws_ticket(user.id),
        expires_in_seconds=settings.WS_TICKET_EXPIRE_SECONDS,
    )


@router.get("/me", response_model=UserMe, summary="The authenticated user")
async def me(user: CurrentUser) -> UserMe:
    return serialize_me(user)
