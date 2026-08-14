"""Tests for pinned messages, starred messages, and interactive polls."""

from __future__ import annotations

import httpx
import pytest

from tests.helpers import make_actor, open_direct, send


@pytest.mark.asyncio
class TestPinsStarsPolls:
    async def test_pin_and_unpin_message(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice", "Alice Smith")
        bob = await make_actor(client, "bob", "Bob Jones")
        conversation_id = await open_direct(alice, bob)

        # Alice sends an announcement
        msg = await send(alice, conversation_id, body="Team meeting at 3 PM!")

        # Alice pins the message
        res_pin = await alice.post(f"/api/v1/conversations/{conversation_id}/pin/{msg['id']}")
        assert res_pin.status_code == 200
        assert res_pin.json()["isPinned"] is True

        # Bob checks pinned messages
        res_pinned = await bob.get(f"/api/v1/conversations/{conversation_id}/pinned")
        assert res_pinned.status_code == 200
        pinned_list = res_pinned.json()
        assert len(pinned_list) == 1
        assert pinned_list[0]["id"] == msg["id"]

        # Alice unpins the message
        res_unpin = await alice.delete(f"/api/v1/conversations/{conversation_id}/pin/{msg['id']}")
        assert res_unpin.status_code == 200
        assert res_unpin.json()["isPinned"] is False

        # Bob checks pinned messages again
        res_pinned_after = await bob.get(f"/api/v1/conversations/{conversation_id}/pinned")
        assert res_pinned_after.status_code == 200
        assert len(res_pinned_after.json()) == 0

    async def test_star_and_list_starred(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice", "Alice Smith")
        bob = await make_actor(client, "bob", "Bob Jones")
        conversation_id = await open_direct(alice, bob)

        msg = await send(bob, conversation_id, body="Remember the project keys: XYZ-123")

        # Alice stars the message
        res_star = await alice.post(f"/api/v1/messages/{msg['id']}/star")
        assert res_star.status_code == 200
        assert res_star.json()["starred"] is True

        # Alice views her starred messages
        res_list = await alice.get("/api/v1/messages/starred")
        assert res_list.status_code == 200
        starred = res_list.json()
        assert len(starred) == 1
        assert starred[0]["id"] == msg["id"]
        assert starred[0]["isStarred"] is True

        # Bob views his starred messages (should be empty because stars are private)
        res_bob = await bob.get("/api/v1/messages/starred")
        assert res_bob.status_code == 200
        assert len(res_bob.json()) == 0

        # Alice unstars the message
        res_unstar = await alice.post(f"/api/v1/messages/{msg['id']}/star")
        assert res_unstar.status_code == 200
        assert res_unstar.json()["starred"] is False

    async def test_interactive_polls(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice", "Alice Smith")
        bob = await make_actor(client, "bob", "Bob Jones")
        conversation_id = await open_direct(alice, bob)

        # Alice creates a poll
        res_poll = await alice.post(
            f"/api/v1/conversations/{conversation_id}/poll",
            json={
                "question": "What's for lunch?",
                "options": ["Pizza", "Sushi", "Salad"],
            },
        )
        assert res_poll.status_code == 200
        poll_msg = res_poll.json()
        assert poll_msg["type"] == "poll"
        assert poll_msg["poll"]["question"] == "What's for lunch?"
        assert len(poll_msg["poll"]["options"]) == 3
        assert poll_msg["poll"]["totalVotes"] == 0

        # Alice votes for Pizza (index 0)
        res_vote_a = await alice.post(
            f"/api/v1/messages/{poll_msg['id']}/poll/vote",
            json={"optionIndex": 0},
        )
        assert res_vote_a.status_code == 200
        vote_data_a = res_vote_a.json()
        assert vote_data_a["poll"]["options"][0]["votes"] == 1
        assert vote_data_a["poll"]["options"][0]["votedByMe"] is True
        assert vote_data_a["poll"]["totalVotes"] == 1

        # Bob votes for Pizza (index 0)
        res_vote_b = await bob.post(
            f"/api/v1/messages/{poll_msg['id']}/poll/vote",
            json={"optionIndex": 0},
        )
        assert res_vote_b.status_code == 200
        vote_data_b = res_vote_b.json()
        assert vote_data_b["poll"]["options"][0]["votes"] == 2
        assert vote_data_b["poll"]["totalVotes"] == 2
        assert vote_data_b["poll"]["options"][0]["percentage"] == 100
