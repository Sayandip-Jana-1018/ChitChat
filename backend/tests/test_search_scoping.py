"""Search access scoping.

Search is the highest-risk read path in the app: it queries across every message
in the database and filters afterwards. If the filter is wrong, it silently
returns other people's private conversations, and nothing in the UI would look
broken. These tests exist to make that failure loud.

They also cover the reason the visibility rules live in one shared query builder:
the conversation-list preview must hide exactly what the thread and search hide.
"""

from __future__ import annotations

import httpx

from tests.helpers import (
    conversation_list,
    create_group,
    make_actor,
    open_direct,
    send,
    thread,
)


async def search(actor, term: str) -> dict:
    response = await actor.get("/api/v1/search", params={"q": term})
    assert response.status_code == 200, response.text
    return response.json()


class TestSearchScoping:
    async def test_messages_from_other_peoples_conversations_are_never_returned(
        self, client: httpx.AsyncClient
    ) -> None:
        """The core privacy assertion for search."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        eve = await make_actor(client, "eve")

        private = await open_direct(alice, bob)
        await send(alice, private, "the secret passphrase is hunter2")

        results = await search(eve, "hunter2")
        assert results["messages"] == []

        # ...while a participant does find it.
        assert [m["body"] for m in (await search(bob, "hunter2"))["messages"]] == [
            "the secret passphrase is hunter2"
        ]

    async def test_search_finds_your_own_messages(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await send(alice, conversation_id, "remember the milk")

        results = await search(alice, "milk")
        assert [m["body"] for m in results["messages"]] == ["remember the milk"]

    async def test_search_is_case_insensitive(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await send(alice, conversation_id, "Reticulating Splines")

        assert len((await search(alice, "reticulating"))["messages"]) == 1

    async def test_messages_deleted_for_everyone_are_excluded(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "retract this embarrassing typo")

        await alice.delete(f"/api/v1/messages/{message['id']}", params={"scope": "everyone"})

        assert (await search(alice, "embarrassing"))["messages"] == []
        assert (await search(bob, "embarrassing"))["messages"] == []

    async def test_messages_deleted_for_me_are_excluded_only_for_me(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "findable text")

        await bob.delete(f"/api/v1/messages/{message['id']}", params={"scope": "me"})

        assert (await search(bob, "findable"))["messages"] == []
        assert len((await search(alice, "findable"))["messages"]) == 1

    async def test_system_messages_are_not_search_results(
        self, client: httpx.AsyncClient
    ) -> None:
        """A group rename is not a message anyone wants to find by searching."""
        alice = await make_actor(client, "alice", "Alice Ferrer")
        bob = await make_actor(client, "bob")
        await create_group(alice, "Trip", [bob])

        results = await search(bob, "created the group")
        assert results["messages"] == []

    async def test_a_member_who_left_keeps_access_to_history_they_saw(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        group_id = await create_group(alice, "Trip", [bob])
        await send(alice, group_id, "distinctive phrase")

        await bob.post(f"/api/v1/conversations/{group_id}/leave")

        # Still searchable for Bob: he legitimately received it.
        assert len((await search(bob, "distinctive"))["messages"]) == 1

    async def test_search_returns_conversations_and_users_too(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob", "Bob Marchetti")
        await open_direct(alice, bob)
        await create_group(alice, "Marchetti Family", [bob])

        results = await search(alice, "marchetti")
        assert any(c["title"] == "Marchetti Family" for c in results["conversations"])
        assert any(c["title"] == "Bob Marchetti" for c in results["conversations"])
        assert [u["username"] for u in results["users"]] == ["bob"]

    async def test_empty_search_term_is_rejected(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        response = await alice.get("/api/v1/search", params={"q": ""})
        assert response.status_code == 422


class TestVisibilityIsConsistentAcrossReadPaths:
    """The reason visibility lives in one shared query builder.

    A message hidden in the thread must also be hidden in the conversation-list
    preview and in search. Three code paths, one definition.
    """

    async def test_deleting_for_me_hides_it_from_thread_list_and_search(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await send(alice, conversation_id, "older message")
        latest = await send(alice, conversation_id, "unique newest text")

        await bob.delete(f"/api/v1/messages/{latest['id']}", params={"scope": "me"})

        # 1. Thread
        page = await thread(bob, conversation_id)
        assert "unique newest text" not in [m["body"] for m in page["items"]]

        # 2. Conversation-list preview must fall back to the previous message,
        #    not keep showing the one Bob deleted.
        preview = (await conversation_list(bob))[0]["lastMessage"]
        assert preview["body"] == "older message"

        # 3. Search
        assert (await search(bob, "unique newest"))["messages"] == []

        # ...and none of it affected Alice.
        alice_preview = (await conversation_list(alice))[0]["lastMessage"]
        assert alice_preview["body"] == "unique newest text"

    async def test_tombstoned_message_shows_in_thread_but_not_in_search(
        self, client: httpx.AsyncClient
    ) -> None:
        """The thread needs the tombstone to render "This message was deleted"."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "oops wrong chat")

        await alice.delete(f"/api/v1/messages/{message['id']}", params={"scope": "everyone"})

        page = await thread(bob, conversation_id)
        tombstone = next(m for m in page["items"] if m["id"] == message["id"])
        assert tombstone["isDeleted"] is True
        assert tombstone["body"] is None  # content is genuinely gone

        assert (await search(bob, "wrong chat"))["messages"] == []
