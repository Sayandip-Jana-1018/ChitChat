"""Group invite links are server-enforced, revocable and bounded."""

from __future__ import annotations

import httpx

from tests.helpers import create_group, make_actor


class TestGroupInvites:
    async def test_admin_can_create_and_member_can_join_once(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Weekend", [bob])

        created = await alice.post(
            f"/api/v1/conversations/{group_id}/invites",
            json={"expiresInHours": 24, "maxUses": 1},
        )
        assert created.status_code == 201, created.text
        token = created.json()["token"]
        assert token

        joined = await carol.post(f"/api/v1/conversations/invites/{token}/join")
        assert joined.status_code == 200, joined.text
        assert {member["user"]["username"] for member in joined.json()["participants"]} == {
            "alice", "bob", "carol"
        }

        # Idempotent for the same person; joining twice does not consume another use.
        again = await carol.post(f"/api/v1/conversations/invites/{token}/join")
        assert again.status_code == 200

        diana = await make_actor(client, "diana")
        exhausted = await diana.post(f"/api/v1/conversations/invites/{token}/join")
        assert exhausted.status_code == 404

    async def test_non_admin_cannot_create_or_list_invites(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Weekend", [bob])

        created = await bob.post(
            f"/api/v1/conversations/{group_id}/invites", json={}
        )
        assert created.status_code == 403
        listed = await bob.get(f"/api/v1/conversations/{group_id}/invites")
        assert listed.status_code == 403

    async def test_revoked_invite_cannot_be_joined(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Weekend", [bob])
        created = await alice.post(f"/api/v1/conversations/{group_id}/invites", json={})
        invite = created.json()

        revoked = await alice.delete(
            f"/api/v1/conversations/{group_id}/invites/{invite['id']}"
        )
        assert revoked.status_code == 200
        attempted = await carol.post(
            f"/api/v1/conversations/invites/{invite['token']}/join"
        )
        assert attempted.status_code == 404

    async def test_list_never_returns_bearer_tokens(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Weekend", [bob])
        await alice.post(f"/api/v1/conversations/{group_id}/invites", json={})

        listed = await alice.get(f"/api/v1/conversations/{group_id}/invites")
        assert listed.status_code == 200
        assert listed.json()[0]["token"] is None
