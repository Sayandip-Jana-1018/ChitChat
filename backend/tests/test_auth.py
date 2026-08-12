"""Authentication flow tests.

Covers the rules that are easy to get subtly wrong and impossible to notice from
the UI: attempt counting, single-use codes, refresh rotation, reuse detection and
token-type confusion.
"""

from __future__ import annotations

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import create_access_token, create_ws_ticket, decode_token
from app.models import OtpCode, RefreshToken, User

FIXED_CODE = "123456"


async def request_otp(client: httpx.AsyncClient, *, username: str) -> httpx.Response:
    return await client.post("/api/v1/auth/request-otp", json={"username": username})


async def verify_otp(
    client: httpx.AsyncClient, *, username: str, code: str = FIXED_CODE
) -> httpx.Response:
    return await client.post(
        "/api/v1/auth/verify-otp", json={"username": username, "code": code}
    )


async def register(client: httpx.AsyncClient, username: str) -> tuple[str, dict]:
    """Complete the full signup flow, returning (access token, user payload)."""
    await request_otp(client, username=username)
    response = await verify_otp(client, username=username)
    assert response.status_code == 200, response.text
    body = response.json()
    return body["accessToken"], body["user"]


def auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


class TestOtpRequest:
    async def test_new_identifier_is_flagged_as_registration(
        self, client: httpx.AsyncClient
    ) -> None:
        response = await request_otp(client, username="newcomer")
        assert response.status_code == 200
        body = response.json()
        assert body["purpose"] == "register"
        assert body["isNewUser"] is True
        # Mocked delivery: the code is returned so the UI can show a dev banner.
        assert body["devCode"] == FIXED_CODE

    async def test_existing_identifier_is_flagged_as_login(
        self, client: httpx.AsyncClient
    ) -> None:
        await register(client, "alice")
        response = await request_otp(client, username="alice")
        assert response.json()["purpose"] == "login"
        assert response.json()["isNewUser"] is False

    async def test_codes_are_never_stored_in_plaintext(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        await request_otp(client, username="alice")
        stored = (await db.scalars(select(OtpCode))).all()
        assert len(stored) == 1
        assert stored[0].code_hash != FIXED_CODE
        assert len(stored[0].code_hash) == 64  # sha256 hex

    async def test_requesting_a_new_code_invalidates_the_previous_one(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        await request_otp(client, username="alice")
        await request_otp(client, username="alice")

        codes = (await db.scalars(select(OtpCode).order_by(OtpCode.id))).all()
        assert len(codes) == 2
        assert codes[0].consumed_at is not None, "superseded code should be invalidated"
        assert codes[1].consumed_at is None

    async def test_requests_are_rate_limited(self, client: httpx.AsyncClient) -> None:
        for _ in range(5):
            assert (await request_otp(client, username="spammer")).status_code == 200
        blocked = await request_otp(client, username="spammer")
        assert blocked.status_code == 429
        assert blocked.json()["code"] == "OTP_RATE_LIMITED"

    async def test_username_is_normalised(self, client: httpx.AsyncClient) -> None:
        response = await client.post(
            "/api/v1/auth/request-otp", json={"username": "  @MixedCase  "}
        )
        assert response.status_code == 200
        assert response.json()["identifier"] == "mixedcase"

    async def test_both_identifiers_is_rejected(self, client: httpx.AsyncClient) -> None:
        response = await client.post(
            "/api/v1/auth/request-otp", json={"username": "alice", "phone": "+14155550123"}
        )
        assert response.status_code == 422
        assert response.json()["code"] == "VALIDATION_ERROR"


class TestOtpVerification:
    async def test_verification_creates_an_account_and_session(
        self, client: httpx.AsyncClient
    ) -> None:
        await request_otp(client, username="alice")
        response = await verify_otp(client, username="alice")

        assert response.status_code == 200
        body = response.json()
        assert body["user"]["username"] == "alice"
        assert body["accessToken"]
        # A brand-new account has no display name yet -> route into onboarding.
        assert body["needsProfile"] is True
        # The refresh token must be an httpOnly cookie, never in the body.
        assert "refreshToken" not in body
        cookie = response.cookies.get(settings.REFRESH_COOKIE_NAME)
        assert cookie

    async def test_wrong_code_is_counted(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        await request_otp(client, username="alice")
        response = await verify_otp(client, username="alice", code="000000")

        assert response.status_code == 400
        assert response.json()["code"] == "OTP_INVALID"

        otp = await db.scalar(select(OtpCode).where(OtpCode.identifier == "alice"))
        assert otp is not None
        # The attempt must be *persisted*, otherwise the limit is bypassable.
        assert otp.attempts == 1

    async def test_attempts_are_capped(self, client: httpx.AsyncClient) -> None:
        await request_otp(client, username="alice")
        for _ in range(settings.OTP_MAX_ATTEMPTS):
            await verify_otp(client, username="alice", code="000000")

        response = await verify_otp(client, username="alice", code=FIXED_CODE)
        assert response.status_code == 400
        assert response.json()["code"] == "OTP_ATTEMPTS_EXCEEDED"

    async def test_a_code_cannot_be_reused(self, client: httpx.AsyncClient) -> None:
        await request_otp(client, username="alice")
        assert (await verify_otp(client, username="alice")).status_code == 200

        replay = await verify_otp(client, username="alice")
        assert replay.status_code == 400
        assert replay.json()["code"] == "OTP_INVALID"

    async def test_verifying_without_requesting_fails(self, client: httpx.AsyncClient) -> None:
        response = await verify_otp(client, username="ghost")
        assert response.status_code == 400
        assert response.json()["code"] == "OTP_INVALID"

    async def test_logging_in_twice_reuses_the_same_account(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        _, first = await register(client, "alice")
        _, second = await register(client, "alice")

        assert first["id"] == second["id"]
        assert (await db.scalars(select(User))).all().__len__() == 1


class TestSessions:
    async def test_refresh_rotates_the_token(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        await register(client, "alice")
        original_cookie = client.cookies.get(settings.REFRESH_COOKIE_NAME)

        response = await client.post("/api/v1/auth/refresh")
        assert response.status_code == 200
        rotated_cookie = response.cookies.get(settings.REFRESH_COOKIE_NAME)
        assert rotated_cookie and rotated_cookie != original_cookie

        tokens = (await db.scalars(select(RefreshToken).order_by(RefreshToken.id))).all()
        assert len(tokens) == 2
        assert tokens[0].revoked_at is not None, "old token must be revoked on rotation"
        assert tokens[1].rotated_from_id == tokens[0].id, "rotation chain must be recorded"

    async def test_reusing_a_rotated_token_revokes_every_session(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        """Token reuse means replay or theft; the safe response is to kill it all."""
        await register(client, "alice")
        stolen = client.cookies.get(settings.REFRESH_COOKIE_NAME)

        await client.post("/api/v1/auth/refresh")  # legitimate rotation

        # Put the already-rotated token back on the client, simulating a stolen
        # cookie being replayed after the real client moved on.
        client.cookies.set(settings.REFRESH_COOKIE_NAME, stolen or "")
        replay = await client.post("/api/v1/auth/refresh")
        assert replay.status_code == 401
        assert replay.json()["code"] == "REFRESH_TOKEN_REUSED"

        live = (await db.scalars(select(RefreshToken).where(RefreshToken.revoked_at.is_(None)))).all()
        assert live == [], "all sessions should be revoked after reuse detection"

    async def test_refresh_without_a_cookie_is_unauthorized(
        self, client: httpx.AsyncClient
    ) -> None:
        response = await client.post("/api/v1/auth/refresh")
        assert response.status_code == 401

    async def test_logout_revokes_the_session(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        await register(client, "alice")
        assert (await client.post("/api/v1/auth/logout")).status_code == 200

        token = await db.scalar(select(RefreshToken))
        assert token is not None and token.revoked_at is not None

    async def test_logout_without_a_session_is_idempotent(
        self, client: httpx.AsyncClient
    ) -> None:
        """Clients must always be able to clear a bad cookie."""
        assert (await client.post("/api/v1/auth/logout")).status_code == 200


class TestTokenHandling:
    async def test_protected_route_requires_a_token(self, client: httpx.AsyncClient) -> None:
        response = await client.get("/api/v1/users/me")
        assert response.status_code == 401
        assert response.json()["code"] == "NOT_AUTHENTICATED"

    async def test_garbage_token_is_rejected(self, client: httpx.AsyncClient) -> None:
        response = await client.get("/api/v1/users/me", headers=auth_headers("not-a-jwt"))
        assert response.status_code == 401
        assert response.json()["code"] == "TOKEN_INVALID"

    async def test_expired_token_is_reported_as_expired(self, client: httpx.AsyncClient) -> None:
        from datetime import timedelta

        token = create_access_token("01ABC", expires_in=timedelta(seconds=-10))
        response = await client.get("/api/v1/users/me", headers=auth_headers(token))
        assert response.status_code == 401
        assert response.json()["code"] == "TOKEN_EXPIRED"

    async def test_token_for_a_deleted_account_is_rejected(
        self, client: httpx.AsyncClient
    ) -> None:
        token = create_access_token("01NONEXISTENT")
        response = await client.get("/api/v1/users/me", headers=auth_headers(token))
        assert response.status_code == 401
        assert response.json()["code"] == "USER_NOT_FOUND"

    async def test_websocket_ticket_cannot_be_used_as_an_access_token(
        self, client: httpx.AsyncClient
    ) -> None:
        """Both are signed with the same key, so the type claim must be enforced."""
        _, user = await register(client, "alice")
        ticket = create_ws_ticket(user["id"])

        response = await client.get("/api/v1/users/me", headers=auth_headers(ticket))
        assert response.status_code == 401
        assert response.json()["code"] == "TOKEN_INVALID"

    async def test_access_token_cannot_be_used_as_a_websocket_ticket(self) -> None:
        from app.core.errors import Unauthorized

        token = create_access_token("01ABC")
        with pytest.raises(Unauthorized):
            decode_token(token, expected_type="ws_ticket")

    async def test_ws_ticket_endpoint_returns_a_short_lived_ticket(
        self, client: httpx.AsyncClient
    ) -> None:
        token, user = await register(client, "alice")
        response = await client.post("/api/v1/auth/ws-ticket", headers=auth_headers(token))

        assert response.status_code == 200
        body = response.json()
        assert body["expiresInSeconds"] == settings.WS_TICKET_EXPIRE_SECONDS
        payload = decode_token(body["ticket"], expected_type="ws_ticket")
        assert payload["sub"] == user["id"]


class TestOnboarding:
    async def test_complete_profile_sets_display_name_and_clears_the_flag(
        self, client: httpx.AsyncClient
    ) -> None:
        token, _ = await register(client, "alice")

        response = await client.post(
            "/api/v1/auth/complete-profile",
            headers=auth_headers(token),
            json={"displayName": "Alice Ferrer", "about": "Designer"},
        )
        assert response.status_code == 200, response.text
        assert response.json()["displayName"] == "Alice Ferrer"

        session = await client.post("/api/v1/auth/refresh")
        assert session.json()["needsProfile"] is False

    async def test_snake_case_bodies_are_also_accepted(self, client: httpx.AsyncClient) -> None:
        """The wire format is camelCase, but snake_case must not break."""
        token, _ = await register(client, "alice")
        response = await client.post(
            "/api/v1/auth/complete-profile",
            headers=auth_headers(token),
            json={"display_name": "Alice Ferrer"},
        )
        assert response.status_code == 200, response.text

    async def test_unknown_fields_are_rejected_loudly(self, client: httpx.AsyncClient) -> None:
        token, _ = await register(client, "alice")
        response = await client.post(
            "/api/v1/auth/complete-profile",
            headers=auth_headers(token),
            json={"displayName": "Alice", "displyName": "typo"},
        )
        assert response.status_code == 422

    async def test_username_collision_is_rejected(self, client: httpx.AsyncClient) -> None:
        await register(client, "taken")
        token, _ = await register(client, "someone")

        response = await client.post(
            "/api/v1/auth/complete-profile",
            headers=auth_headers(token),
            json={"displayName": "Someone", "username": "taken"},
        )
        assert response.status_code == 409
        assert response.json()["code"] == "IDENTIFIER_TAKEN"
