"""Tests for call log history endpoints."""

from __future__ import annotations

import httpx

from tests.helpers import make_actor, open_direct, send


class TestCallLogs:
    async def test_list_call_logs(self, client: httpx.AsyncClient) -> None:
        alice = await make_actor(client, "alice", "Alice Smith")
        bob = await make_actor(client, "bob", "Bob Jones")
        conversation_id = await open_direct(alice, bob)

        # Alice places a voice call to Bob and ends it after 1m 20s
        await send(alice, conversation_id, body="📞 Voice call ended · 01:20")
        # Bob places a video call to Alice and it's missed
        await send(bob, conversation_id, body="📹 Missed video call")
        # Regular chat message (should NOT appear in call log)
        await send(alice, conversation_id, body="Hey Bob!")

        # Alice checks all calls
        res = await alice.get("/api/v1/calls?filter=all")
        assert res.status_code == 200
        logs = res.json()
        assert len(logs) == 2

        # Most recent call is Bob's missed video call
        assert logs[0]["callType"] == "video"
        assert logs[0]["isMissed"] is True
        assert logs[0]["isOutgoing"] is False
        assert logs[0]["conversationTitle"] == "Bob Jones"

        # Previous call is Alice's voice call
        assert logs[1]["callType"] == "audio"
        assert logs[1]["isMissed"] is False
        assert logs[1]["isOutgoing"] is True
        assert logs[1]["durationSeconds"] == 80
        assert logs[1]["durationFormatted"] == "01:20"

        # Filter missed calls only
        missed_res = await alice.get("/api/v1/calls?filter=missed")
        assert missed_res.status_code == 200
        missed_logs = missed_res.json()
        assert len(missed_logs) == 1
        assert missed_logs[0]["isMissed"] is True

        # Delete call log item for Alice
        del_res = await alice.delete(f"/api/v1/calls/{logs[0]['id']}")
        assert del_res.status_code == 200

        # Alice now only sees 1 call
        after_del = await alice.get("/api/v1/calls?filter=all")
        assert len(after_del.json()) == 1

        # Bob still sees both calls
        bob_res = await bob.get("/api/v1/calls?filter=all")
        assert len(bob_res.json()) == 2
