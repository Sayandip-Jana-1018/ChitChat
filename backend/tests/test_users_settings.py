"""User profile, search and settings tests.

The privacy assertions here are the point: a toggle that only changes what the
client renders is not a privacy feature, so these verify the *server* stops
sending the data.
"""

from __future__ import annotations

import httpx

from app.realtime.presence import presence
from tests.test_auth import auth_headers, register


class TestSettings:
    async def test_defaults_are_returned_for_a_new_account(
        self, client: httpx.AsyncClient
    ) -> None:
        token, _ = await register(client, "alice")
        response = await client.get("/api/v1/users/me/settings", headers=auth_headers(token))

        assert response.status_code == 200
        body = response.json()
        assert body["themeMode"] == "system"
        assert body["accentHex"] == "#3A6FF7"
        assert body["readReceiptsEnabled"] is True
        assert body["lastSeenVisible"] is True

    async def test_partial_update_leaves_other_settings_untouched(
        self, client: httpx.AsyncClient
    ) -> None:
        """A naive model_dump() would null every omitted field."""
        token, _ = await register(client, "alice")

        await client.patch(
            "/api/v1/users/me/settings",
            headers=auth_headers(token),
            json={"readReceiptsEnabled": False},
        )
        response = await client.patch(
            "/api/v1/users/me/settings",
            headers=auth_headers(token),
            json={"accentHex": "#FF5A5F"},
        )

        body = response.json()
        assert body["accentHex"] == "#FF5A5F"
        assert body["readReceiptsEnabled"] is False, "unrelated setting was clobbered"

    async def test_theme_persists_across_sessions(self, client: httpx.AsyncClient) -> None:
        """Theme lives server-side so it follows the user to another device."""
        token, _ = await register(client, "alice")
        await client.patch(
            "/api/v1/users/me/settings",
            headers=auth_headers(token),
            json={"themeMode": "dark", "accentHex": "#7C5CFF", "accentName": "Iris"},
        )

        await client.post("/api/v1/auth/logout")
        fresh_token, _ = await register(client, "alice")

        response = await client.get(
            "/api/v1/users/me/settings", headers=auth_headers(fresh_token)
        )
        assert response.json()["themeMode"] == "dark"
        assert response.json()["accentHex"] == "#7C5CFF"

    async def test_invalid_accent_colour_is_rejected(self, client: httpx.AsyncClient) -> None:
        token, _ = await register(client, "alice")
        response = await client.patch(
            "/api/v1/users/me/settings",
            headers=auth_headers(token),
            json={"accentHex": "not-a-colour"},
        )
        assert response.status_code == 422

    async def test_empty_update_is_rejected(self, client: httpx.AsyncClient) -> None:
        token, _ = await register(client, "alice")
        response = await client.patch(
            "/api/v1/users/me/settings", headers=auth_headers(token), json={}
        )
        assert response.status_code == 422


class TestPresencePrivacy:
    async def test_presence_reflects_real_socket_state(self, client: httpx.AsyncClient) -> None:
        token, alice = await register(client, "alice")
        _, bob = await register(client, "bob")

        offline = await client.get(f"/api/v1/users/{bob['id']}", headers=auth_headers(token))
        assert offline.json()["isOnline"] is False

        presence.add_connection(bob["id"])
        online = await client.get(f"/api/v1/users/{bob['id']}", headers=auth_headers(token))
        assert online.json()["isOnline"] is True
        assert alice["id"]

    async def test_last_seen_visible_off_hides_presence_from_others(
        self, client: httpx.AsyncClient
    ) -> None:
        bob_token, bob = await register(client, "bob")
        await client.patch(
            "/api/v1/users/me/settings",
            headers=auth_headers(bob_token),
            json={"lastSeenVisible": False},
        )
        presence.add_connection(bob["id"])

        alice_token, _ = await register(client, "alice")
        response = await client.get(
            f"/api/v1/users/{bob['id']}", headers=auth_headers(alice_token)
        )

        body = response.json()
        assert body["lastSeenAt"] is None
        # Online status is gated by the same setting: revealing "online now" while
        # hiding "last seen 2m ago" would make the toggle pointless.
        assert body["isOnline"] is False

    async def test_hiding_last_seen_does_not_hide_it_from_yourself(
        self, client: httpx.AsyncClient
    ) -> None:
        token, bob = await register(client, "bob")
        await client.patch(
            "/api/v1/users/me/settings",
            headers=auth_headers(token),
            json={"lastSeenVisible": False},
        )
        presence.add_connection(bob["id"])

        response = await client.get("/api/v1/users/me", headers=auth_headers(token))
        assert response.json()["isOnline"] is True


class TestUserSearch:
    async def test_search_matches_username_and_display_name(
        self, client: httpx.AsyncClient
    ) -> None:
        token, _ = await register(client, "alice")
        bob_token, _ = await register(client, "bobby")
        await client.post(
            "/api/v1/auth/complete-profile",
            headers=auth_headers(bob_token),
            json={"displayName": "Bob Marchetti"},
        )

        by_username = await client.get(
            "/api/v1/users/search", params={"q": "bobb"}, headers=auth_headers(token)
        )
        assert [u["username"] for u in by_username.json()] == ["bobby"]

        by_name = await client.get(
            "/api/v1/users/search", params={"q": "marchetti"}, headers=auth_headers(token)
        )
        assert [u["username"] for u in by_name.json()] == ["bobby"]

    async def test_search_excludes_yourself(self, client: httpx.AsyncClient) -> None:
        token, _ = await register(client, "alice")
        response = await client.get(
            "/api/v1/users/search", params={"q": "alice"}, headers=auth_headers(token)
        )
        assert response.json() == []

    async def test_search_is_case_insensitive(self, client: httpx.AsyncClient) -> None:
        token, _ = await register(client, "alice")
        await register(client, "bobby")
        response = await client.get(
            "/api/v1/users/search", params={"q": "BOBBY"}, headers=auth_headers(token)
        )
        assert len(response.json()) == 1


class TestProfileUpdates:
    async def test_display_name_and_about_can_be_updated(
        self, client: httpx.AsyncClient
    ) -> None:
        token, _ = await register(client, "alice")
        response = await client.patch(
            "/api/v1/users/me",
            headers=auth_headers(token),
            json={"displayName": "Alice F.", "about": "Coffee first"},
        )
        assert response.status_code == 200
        assert response.json()["displayName"] == "Alice F."
        assert response.json()["about"] == "Coffee first"

    async def test_taking_an_existing_username_is_rejected(
        self, client: httpx.AsyncClient
    ) -> None:
        await register(client, "taken")
        token, _ = await register(client, "alice")
        response = await client.patch(
            "/api/v1/users/me", headers=auth_headers(token), json={"username": "taken"}
        )
        assert response.status_code == 409

    async def test_username_only_account_cannot_remove_its_last_identifier(
        self, client: httpx.AsyncClient
    ) -> None:
        token, _ = await register(client, "alice")
        response = await client.patch(
            "/api/v1/users/me", headers=auth_headers(token), json={"username": None}
        )
        assert response.status_code == 400

    async def test_unknown_user_returns_404_envelope(self, client: httpx.AsyncClient) -> None:
        token, _ = await register(client, "alice")
        response = await client.get("/api/v1/users/01NOPE", headers=auth_headers(token))
        assert response.status_code == 404
        assert response.json()["code"] == "USER_NOT_FOUND"
