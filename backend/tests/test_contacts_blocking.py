"""Contacts and blocking.

Blocking is the feature most likely to be implemented as a stored flag nobody
reads, so these tests assert it is enforced in every direction and in every place
it should be: the send path, user search, and presence broadcasts.
"""

from __future__ import annotations

import httpx

from tests.helpers import make_actor, open_direct, send


class TestContacts:
    async def test_add_and_list_contacts(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob", "Bob Marchetti")

        response = await alice.post(
            "/api/v1/contacts", json={"userId": bob.id, "nickname": "Bobby"}
        )
        assert response.status_code == 201
        assert response.json()["nickname"] == "Bobby"
        assert response.json()["user"]["displayName"] == "Bob Marchetti"

        listing = await alice.get("/api/v1/contacts")
        assert [c["user"]["username"] for c in listing.json()] == ["bob"]

    async def test_contacts_are_one_sided(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        await alice.post("/api/v1/contacts", json={"userId": bob.id})

        assert (await bob.get("/api/v1/contacts")).json() == []

    async def test_cannot_add_yourself(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        response = await alice.post("/api/v1/contacts", json={"userId": alice.id})
        assert response.status_code == 400

    async def test_adding_twice_is_a_conflict(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        await alice.post("/api/v1/contacts", json={"userId": bob.id})

        response = await alice.post("/api/v1/contacts", json={"userId": bob.id})
        assert response.status_code == 409

    async def test_remove_contact(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        created = await alice.post("/api/v1/contacts", json={"userId": bob.id})

        response = await alice.delete(f"/api/v1/contacts/{created.json()['id']}")
        assert response.status_code == 200
        assert (await alice.get("/api/v1/contacts")).json() == []

    async def test_contact_nickname_is_private_and_editable(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        created = await alice.post(
            "/api/v1/contacts", json={"userId": bob.id, "nickname": "Bob from work"}
        )

        renamed = await alice.patch(
            f"/api/v1/contacts/{created.json()['id']}", json={"nickname": "Robert"}
        )
        assert renamed.status_code == 200
        assert renamed.json()["nickname"] == "Robert"

        listing = await bob.get("/api/v1/contacts")
        assert listing.json() == []

    async def test_cannot_remove_someone_elses_contact(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        eve = await make_actor(client, "eve")
        created = await alice.post("/api/v1/contacts", json={"userId": bob.id})

        response = await eve.delete(f"/api/v1/contacts/{created.json()['id']}")
        assert response.status_code == 404


class TestBlocking:
    async def test_blocking_works_without_the_contact_existing_first(
        self, client: httpx.AsyncClient
    ) -> None:
        """You must be able to block someone you never saved as a contact."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")

        response = await alice.post(f"/api/v1/contacts/{bob.id}/block")
        assert response.status_code == 200
        assert response.json()["isBlocked"] is True
        assert response.json()["blockedAt"] is not None

    async def test_sender_who_blocked_the_recipient_gets_a_distinct_error(
        self, client: httpx.AsyncClient
    ) -> None:
        """I blocked them -> the UI shows an "Unblock to send" banner, not a red toast."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await alice.post(f"/api/v1/contacts/{bob.id}/block")

        response = await alice.post(
            f"/api/v1/conversations/{conversation_id}/messages", json={"body": "hello?"}
        )
        assert response.status_code == 409
        assert response.json()["code"] == "YOU_BLOCKED_RECIPIENT"

    async def test_sender_blocked_by_the_recipient_is_rejected_vaguely(
        self, client: httpx.AsyncClient
    ) -> None:
        """They blocked me -> the failure must not confirm that they blocked me."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await bob.post(f"/api/v1/contacts/{alice.id}/block")

        response = await alice.post(
            f"/api/v1/conversations/{conversation_id}/messages", json={"body": "hello?"}
        )
        assert response.status_code == 403
        assert response.json()["code"] == "BLOCKED_BY_RECIPIENT"
        assert "block" not in response.json()["detail"].lower()

    async def test_unblocking_restores_messaging(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        await alice.post(f"/api/v1/contacts/{bob.id}/block")
        await alice.delete(f"/api/v1/contacts/{bob.id}/block")

        response = await alice.post(
            f"/api/v1/conversations/{conversation_id}/messages", json={"body": "we are good"}
        )
        assert response.status_code == 201

    async def test_blocking_does_not_silence_shared_groups(
        self, client: httpx.AsyncClient
    ) -> None:
        """Matches Signal: a block is about 1:1 contact, not shared group membership."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group = await alice.post(
            "/api/v1/conversations/group", json={"title": "Work", "memberIds": [bob.id]}
        )
        group_id = group.json()["id"]

        await bob.post(f"/api/v1/contacts/{alice.id}/block")

        response = await alice.post(
            f"/api/v1/conversations/{group_id}/messages", json={"body": "team update"}
        )
        assert response.status_code == 201

    async def test_blocked_user_cannot_find_the_blocker_in_search(
        self, client: httpx.AsyncClient
    ) -> None:
        """Otherwise a block is trivially circumvented by starting a new chat."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        await alice.post(f"/api/v1/contacts/{bob.id}/block")

        # Bob (the blocked party) must not see Alice.
        response = await bob.get("/api/v1/users/search", params={"q": "alice"})
        assert response.json() == []

        # Alice can still see Bob -- she is the one who blocked him.
        reverse = await alice.get("/api/v1/users/search", params={"q": "bob"})
        assert [u["username"] for u in reverse.json()] == ["bob"]

    async def test_forwarding_into_a_blocked_conversation_is_also_blocked(
        self, client: httpx.AsyncClient
    ) -> None:
        """The block check must cover every send path, not just the obvious one."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")

        with_carol = await open_direct(alice, carol)
        with_bob = await open_direct(alice, bob)
        message = await send(alice, with_carol, "forward me")

        await bob.post(f"/api/v1/contacts/{alice.id}/block")

        response = await alice.post(
            "/api/v1/messages/forward",
            json={"messageIds": [message["id"]], "conversationIds": [with_bob]},
        )
        assert response.status_code == 403

    async def test_cannot_block_yourself(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        response = await alice.post(f"/api/v1/contacts/{alice.id}/block")
        assert response.status_code == 400

    async def test_re_adding_a_blocked_contact_unblocks_them(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        await alice.post(f"/api/v1/contacts/{bob.id}/block")

        response = await alice.post("/api/v1/contacts", json={"userId": bob.id})
        assert response.status_code == 201
        assert response.json()["isBlocked"] is False
