"""Conversation and messaging tests: authorization, status lifecycle, unread."""

from __future__ import annotations

import httpx

from app.models.enums import ReceiptStatus
from tests.helpers import (
    conversation_list,
    create_group,
    make_actor,
    open_direct,
    send,
    thread,
)


class TestDirectConversations:
    async def test_opening_a_direct_chat_is_idempotent(self, client: httpx.AsyncClient) -> None:
        """Double-tapping "message" must not create two conversations."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")

        first = await open_direct(alice, bob)
        second = await open_direct(alice, bob)
        assert first == second

        # And from the other side too -- the sorted direct_key makes it symmetric.
        third = await open_direct(bob, alice)
        assert third == first

    async def test_direct_chat_resolves_the_counterpart_name(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice", "Alice Ferrer")
        bob = await make_actor(client, "bob", "Bob Marchetti")
        conversation_id = await open_direct(alice, bob)

        response = await alice.get(f"/api/v1/conversations/{conversation_id}")
        body = response.json()
        # A direct conversation has no stored title; the server resolves it so the
        # client never has to special-case direct vs group rendering.
        assert body["title"] == "Bob Marchetti"
        assert body["counterpart"]["displayName"] == "Bob Marchetti"

    async def test_cannot_message_yourself(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        response = await alice.post("/api/v1/conversations/direct", json={"userId": alice.id})
        assert response.status_code == 400


class TestConversationAuthorization:
    async def test_non_participant_cannot_read_a_conversation(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        eve = await make_actor(client, "eve")
        conversation_id = await open_direct(alice, bob)

        response = await eve.get(f"/api/v1/conversations/{conversation_id}")
        # 404, not 403: confirming existence would leak that these two people talk.
        assert response.status_code == 404
        assert response.json()["code"] == "CONVERSATION_NOT_FOUND"

    async def test_non_participant_cannot_read_the_thread(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        eve = await make_actor(client, "eve")
        conversation_id = await open_direct(alice, bob)
        await send(alice, conversation_id, "secret")

        response = await eve.get(f"/api/v1/conversations/{conversation_id}/messages")
        assert response.status_code == 404

    async def test_non_participant_cannot_send(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        eve = await make_actor(client, "eve")
        conversation_id = await open_direct(alice, bob)

        response = await eve.post(
            f"/api/v1/conversations/{conversation_id}/messages", json={"body": "hello"}
        )
        assert response.status_code == 404


class TestSending:
    async def test_send_and_read_back(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        await send(alice, conversation_id, "Hello Bob")
        page = await thread(bob, conversation_id)

        assert [m["body"] for m in page["items"]] == ["Hello Bob"]
        assert page["items"][0]["sender"]["username"] == "alice"

    async def test_empty_message_is_rejected(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        response = await alice.post(
            f"/api/v1/conversations/{conversation_id}/messages", json={"body": "   "}
        )
        assert response.status_code == 422

    async def test_client_nonce_makes_send_idempotent(self, client: httpx.AsyncClient) -> None:
        """A retry after a timeout must not post twice."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        first = await send(alice, conversation_id, "only once", clientNonce="abc-123")
        second = await send(alice, conversation_id, "only once", clientNonce="abc-123")

        assert first["id"] == second["id"]
        page = await thread(bob, conversation_id)
        assert len(page["items"]) == 1

    async def test_messages_are_returned_oldest_first(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        for index in range(5):
            await send(alice, conversation_id, f"message {index}")

        page = await thread(bob, conversation_id)
        assert [m["body"] for m in page["items"]] == [f"message {i}" for i in range(5)]

    async def test_pagination_walks_backwards_without_gaps(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        for index in range(12):
            await send(alice, conversation_id, f"m{index}")

        newest = await thread(bob, conversation_id, limit=5)
        assert [m["body"] for m in newest["items"]] == ["m7", "m8", "m9", "m10", "m11"]
        assert newest["hasMore"] is True

        older = await thread(bob, conversation_id, limit=5, before=newest["nextCursor"])
        assert [m["body"] for m in older["items"]] == ["m2", "m3", "m4", "m5", "m6"]

        oldest = await thread(bob, conversation_id, limit=5, before=older["nextCursor"])
        assert [m["body"] for m in oldest["items"]] == ["m0", "m1"]
        assert oldest["hasMore"] is False

    async def test_reply_must_reference_a_message_in_the_same_conversation(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")

        first = await open_direct(alice, bob)
        second = await open_direct(alice, carol)
        message = await send(alice, first, "in the first chat")

        response = await alice.post(
            f"/api/v1/conversations/{second}/messages",
            json={"body": "quoting across conversations", "replyToId": message["id"]},
        )
        assert response.status_code == 400

    async def test_reply_is_serialized_as_a_quote(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        original = await send(alice, conversation_id, "the original")
        reply = await send(bob, conversation_id, "responding", replyToId=original["id"])

        assert reply["replyTo"]["id"] == original["id"]
        assert reply["replyTo"]["body"] == "the original"
        assert reply["replyTo"]["senderDisplayName"] == "Alice"


class TestMessageStatusLifecycle:
    async def test_new_message_starts_as_sent_with_a_receipt_per_recipient(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Trip", [bob, carol])

        message = await send(alice, group_id, "hello all")
        assert message["status"] == ReceiptStatus.SENT
        assert message["recipientCount"] == 2
        assert message["readCount"] == 0

    async def test_reading_advances_status_to_read(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        message = await send(alice, conversation_id, "did you see this?")

        await bob.post(f"/api/v1/conversations/{conversation_id}/read")

        page = await thread(alice, conversation_id)
        assert page["items"][0]["status"] == ReceiptStatus.READ
        assert page["items"][0]["readCount"] == 1
        assert message["id"] == page["items"][0]["id"]

    async def test_group_status_is_the_weakest_across_recipients(
        self, client: httpx.AsyncClient
    ) -> None:
        """Signal's check marks mean "everyone", not "someone"."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Trip", [bob, carol])
        await send(alice, group_id, "hello all")

        await bob.post(f"/api/v1/conversations/{group_id}/read")

        page = await thread(alice, group_id)
        message = next(m for m in page["items"] if m["body"] == "hello all")
        assert message["readCount"] == 1
        assert message["status"] == ReceiptStatus.SENT, "one reader must not mark it read"

        await carol.post(f"/api/v1/conversations/{group_id}/read")
        page = await thread(alice, group_id)
        message = next(m for m in page["items"] if m["body"] == "hello all")
        assert message["readCount"] == 2
        assert message["status"] == ReceiptStatus.READ

    async def test_recipients_do_not_see_status(self, client: httpx.AsyncClient) -> None:
        """Only the sender gets check marks."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await send(alice, conversation_id, "hi")

        page = await thread(bob, conversation_id)
        assert page["items"][0]["status"] is None

    async def test_read_receipts_disabled_suppresses_receipts_but_clears_unread(
        self, client: httpx.AsyncClient
    ) -> None:
        """The privacy setting must gate the *sender's* view, not the reader's badge."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await bob.patch("/api/v1/users/me/settings", json={"readReceiptsEnabled": False})

        await send(alice, conversation_id, "can you see this?")
        await bob.post(f"/api/v1/conversations/{conversation_id}/read")

        # Alice must not learn that Bob read it.
        page = await thread(alice, conversation_id)
        assert page["items"][0]["status"] == ReceiptStatus.SENT
        assert page["items"][0]["readCount"] == 0

        # But Bob's own unread badge must still clear.
        conversations = await conversation_list(bob)
        assert conversations[0]["unreadCount"] == 0


class TestUnreadCounts:
    async def test_unread_counts_only_other_peoples_messages(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        await send(alice, conversation_id, "one")
        await send(alice, conversation_id, "two")
        await send(bob, conversation_id, "mine")

        bob_view = (await conversation_list(bob))[0]
        assert bob_view["unreadCount"] == 2, "own messages must not count"

        alice_view = (await conversation_list(alice))[0]
        assert alice_view["unreadCount"] == 1

    async def test_reading_clears_unread(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await send(alice, conversation_id, "one")
        await send(alice, conversation_id, "two")

        await bob.post(f"/api/v1/conversations/{conversation_id}/read")
        assert (await conversation_list(bob))[0]["unreadCount"] == 0

    async def test_reading_up_to_a_specific_message_leaves_the_rest_unread(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        first = await send(alice, conversation_id, "one")
        await send(alice, conversation_id, "two")
        await send(alice, conversation_id, "three")

        await bob.post(
            f"/api/v1/conversations/{conversation_id}/read",
            json={"messageId": first["id"]},
        )
        assert (await conversation_list(bob))[0]["unreadCount"] == 2

    async def test_read_pointer_never_moves_backwards(self, client: httpx.AsyncClient) -> None:
        """Out-of-order read events must not resurrect an unread badge."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        first = await send(alice, conversation_id, "one")
        await send(alice, conversation_id, "two")

        await bob.post(f"/api/v1/conversations/{conversation_id}/read")
        await bob.post(
            f"/api/v1/conversations/{conversation_id}/read",
            json={"messageId": first["id"]},
        )
        assert (await conversation_list(bob))[0]["unreadCount"] == 0

    async def test_system_messages_do_not_create_unread_badges(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Trip", [bob])
        await bob.post(f"/api/v1/conversations/{group_id}/read")

        await alice.post(f"/api/v1/conversations/{group_id}/members", json={"userIds": [carol.id]})

        bob_view = next(c for c in await conversation_list(bob) if c["id"] == group_id)
        assert bob_view["unreadCount"] == 0, "a group event should not badge as unread"


class TestConversationListOrdering:
    async def test_list_is_sorted_by_recent_activity(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")

        with_bob = await open_direct(alice, bob)
        with_carol = await open_direct(alice, carol)

        await send(alice, with_bob, "hi bob")
        assert [c["id"] for c in await conversation_list(alice)][0] == with_bob

        await send(alice, with_carol, "hi carol")
        assert [c["id"] for c in await conversation_list(alice)][0] == with_carol

    async def test_pinned_conversations_float_to_the_top(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        with_bob = await open_direct(alice, bob)
        with_carol = await open_direct(alice, carol)

        await send(alice, with_carol, "most recent")
        await alice.patch(f"/api/v1/conversations/{with_bob}/state", json={"isPinned": True})

        assert [c["id"] for c in await conversation_list(alice)][0] == with_bob

    async def test_archived_conversations_only_appear_in_the_archived_filter(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await send(alice, conversation_id, "hi")

        await alice.patch(
            f"/api/v1/conversations/{conversation_id}/state", json={"isArchived": True}
        )

        assert await conversation_list(alice, filter="all") == []
        archived = await conversation_list(alice, filter="archived")
        assert [c["id"] for c in archived] == [conversation_id]

    async def test_unread_filter_only_shows_unread(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        with_bob = await open_direct(alice, bob)
        with_carol = await open_direct(alice, carol)

        await send(bob, with_bob, "unread one")
        await send(alice, with_carol, "my own message")

        unread = await conversation_list(alice, filter="unread")
        assert [c["id"] for c in unread] == [with_bob]

    async def test_groups_filter_excludes_direct_chats(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        await open_direct(alice, bob)
        group_id = await create_group(alice, "Trip", [bob])

        groups = await conversation_list(alice, filter="groups")
        assert [c["id"] for c in groups] == [group_id]

    async def test_state_flags_are_private_to_each_participant(
        self, client: httpx.AsyncClient
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await send(alice, conversation_id, "hi")

        await alice.patch(f"/api/v1/conversations/{conversation_id}/state", json={"isPinned": True})

        bob_view = (await conversation_list(bob))[0]
        assert bob_view["isPinned"] is False, "pin must not leak to the other participant"


class TestDrafts:
    async def test_draft_round_trips(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        await alice.put(
            f"/api/v1/conversations/{conversation_id}/draft",
            json={"text": "half-written thought"},
        )
        response = await alice.get(f"/api/v1/conversations/{conversation_id}")
        assert response.json()["draftText"] == "half-written thought"

        # Drafts are per-user, not per-conversation.
        bob_response = await bob.get(f"/api/v1/conversations/{conversation_id}")
        assert bob_response.json()["draftText"] is None

    async def test_clearing_a_draft(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        await alice.put(f"/api/v1/conversations/{conversation_id}/draft", json={"text": "x"})
        await alice.put(f"/api/v1/conversations/{conversation_id}/draft", json={"text": None})

        response = await alice.get(f"/api/v1/conversations/{conversation_id}")
        assert response.json()["draftText"] is None
