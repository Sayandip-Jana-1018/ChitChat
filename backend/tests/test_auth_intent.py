"""Sign-in and sign-up must mean different things, and codes must not leak.

Two regressions this file locks down.

1. `dev_code` was returned unconditionally. In production DEV_FIXED_OTP is empty,
   so `generate_otp_code()` produces a *random* code -- which was then handed back
   in the HTTP response. Anyone could request a code for any username, read it out
   of the JSON, and sign in as that person. It slipped past the production config
   gate because DEV_FIXED_OTP genuinely was unset; the leak was in the response
   body, not the configuration.

2. Verifying a code for an unknown identifier always created an account, whichever
   screen the user came from. A mistyped username on the login screen therefore
   registered a new blank user and dropped them into onboarding -- which to the
   person affected looks exactly like the app having lost their profile.
"""

from __future__ import annotations

import httpx
import pytest
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models import User
from tests.test_auth import auth_headers, register


async def request_otp(client: httpx.AsyncClient, username: str, intent: str | None = None):
    body: dict[str, object] = {"username": username}
    if intent:
        body["intent"] = intent
    return await client.post("/api/v1/auth/request-otp", json=body)


class TestDevCodeExposure:
    async def test_code_is_returned_only_while_a_fixed_otp_is_configured(
        self, client: httpx.AsyncClient
    ) -> None:
        """The demo convenience, still working."""
        assert settings.DEV_FIXED_OTP, "test environment expects the fixed demo code"
        response = await request_otp(client, "alice", "register")
        assert response.json()["devCode"] == settings.DEV_FIXED_OTP

    async def test_code_is_never_returned_without_a_fixed_otp(
        self, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The production shape: no code in the response, ever.

        This is the whole finding. With DEV_FIXED_OTP empty the code is random and
        genuinely secret, so echoing it back is a complete authentication bypass.
        """
        monkeypatch.setattr(settings, "DEV_FIXED_OTP", None)

        response = await request_otp(client, "alice", "register")

        assert response.status_code == 200
        body = response.json()
        assert body["devCode"] is None
        # And no other field smuggles it out either.
        assert "123456" not in response.text


class TestLoginIntent:
    async def test_login_with_an_unknown_username_is_rejected(
        self, client: httpx.AsyncClient
    ) -> None:
        response = await request_otp(client, "nobody", "login")

        assert response.status_code == 404
        assert response.json()["code"] == "USER_NOT_FOUND"

    async def test_login_with_an_unknown_username_creates_nothing(
        self, client: httpx.AsyncClient
    ) -> None:
        """The regression: a typo used to silently register an account."""
        await request_otp(client, "typoed_name", "login")

        # A subsequent register must still be possible -- proving the failed login
        # did not quietly claim the username.
        response = await request_otp(client, "typoed_name", "register")
        assert response.status_code == 200
        assert response.json()["isNewUser"] is True

    async def test_login_with_an_existing_username_proceeds(
        self, client: httpx.AsyncClient
    ) -> None:
        await register(client, "alice")

        response = await request_otp(client, "alice", "login")
        assert response.status_code == 200
        assert response.json()["purpose"] == "login"
        assert response.json()["isNewUser"] is False


class TestRegisterIntent:
    async def test_registering_an_existing_username_is_rejected(
        self, client: httpx.AsyncClient
    ) -> None:
        await register(client, "alice")

        response = await request_otp(client, "alice", "register")
        assert response.status_code == 409
        assert response.json()["code"] == "IDENTIFIER_TAKEN"

    async def test_registering_a_new_username_proceeds(
        self, client: httpx.AsyncClient
    ) -> None:
        response = await request_otp(client, "newcomer", "register")
        assert response.status_code == 200
        assert response.json()["purpose"] == "register"


class TestVerifyGuards:
    async def test_a_login_code_cannot_create_an_account(
        self, client: httpx.AsyncClient, db: AsyncSession
    ) -> None:
        """Belt and braces for the account-deleted-mid-flow race.

        The OTP row records the purpose it was issued under, so even if the account
        disappears between requesting and verifying, a LOGIN code cannot mint a
        replacement.
        """
        await register(client, "alice")
        await request_otp(client, "alice", "login")

        # Simulate the account vanishing after the code was issued.
        await db.execute(delete(User).where(User.username == "alice"))
        await db.commit()

        response = await client.post(
            "/api/v1/auth/verify-otp",
            json={"username": "alice", "code": settings.DEV_FIXED_OTP},
        )
        assert response.status_code == 404
        assert response.json()["code"] == "USER_NOT_FOUND"

    async def test_omitting_intent_preserves_the_previous_behaviour(
        self, client: httpx.AsyncClient
    ) -> None:
        """`intent` is optional so an un-updated client keeps working."""
        response = await request_otp(client, "legacy_client")
        assert response.status_code == 200
        assert response.json()["isNewUser"] is True

    async def test_profile_survives_signing_out_and_back_in(
        self, client: httpx.AsyncClient
    ) -> None:
        """The user-visible symptom: "it keeps asking for my name again"."""
        token, _ = await register(client, "alice")
        await client.post(
            "/api/v1/auth/complete-profile",
            headers=auth_headers(token),
            json={"displayName": "Alice Ferrer", "about": "Designer"},
        )
        await client.post("/api/v1/auth/logout")

        await request_otp(client, "alice", "login")
        response = await client.post(
            "/api/v1/auth/verify-otp",
            json={"username": "alice", "code": settings.DEV_FIXED_OTP},
        )

        assert response.status_code == 200
        body = response.json()
        assert body["needsProfile"] is False, "should not be sent back to onboarding"
        assert body["user"]["displayName"] == "Alice Ferrer"
        assert body["user"]["about"] == "Designer"
