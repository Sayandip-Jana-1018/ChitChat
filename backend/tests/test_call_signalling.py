"""Authorization on the WebRTC call-signalling relay.

The relay originally lived inline in the socket router and performed no checks at
all: it read `conversationId` / `toUserId` off the client frame and sent wherever it
was told. So any authenticated user could ring any other user by id -- which
bypassed blocking entirely and made the block feature decorative for calls -- or
inject fake incoming-call events into a conversation they were not part of.

These tests drive `CallService.relay_signal` directly against a recording stand-in
for the connection manager. A live WebSocket would add event-loop and harness
dependencies without testing anything extra: the authorization decisions are pure
service logic, and that is what must not regress.
"""

from __future__ import annotations

from typing import Any

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.realtime.events import Event, EventType
from app.services.call_service import CallService
from tests.helpers import create_group, make_actor, open_direct


class RecordingManager:
    """Captures what would have gone out over the sockets."""

    def __init__(self) -> None:
        self.sent: list[tuple[str, Event]] = []

    async def send_to_user(self, user_id: str, message: Event, **_kwargs: Any) -> None:
        self.sent.append((user_id, message))

    @property
    def recipients(self) -> list[str]:
        return [user_id for user_id, _ in self.sent]


@pytest.fixture
def relay(monkeypatch: pytest.MonkeyPatch) -> RecordingManager:
    """Swap the module-level connection manager for a recorder.

    `relay_signal` imports the manager inside the function body, so the name is
    resolved from the module at call time and patching the module attribute is
    sufficient.
    """
    recorder = RecordingManager()
    import app.realtime.connection_manager as connection_manager

    monkeypatch.setattr(connection_manager, "manager", recorder)
    return recorder


class TestParticipationGate:
    async def test_non_participant_cannot_inject_a_call_into_a_conversation(
        self, client: httpx.AsyncClient, db: AsyncSession, relay: RecordingManager
    ) -> None:
        """The headline hole: fake incoming calls in someone else's chat."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        eve = await make_actor(client, "eve")
        conversation_id = await open_direct(alice, bob)

        await CallService(db).relay_signal(
            sender_id=eve.id,
            event_type=EventType.CALL_START,
            payload={"conversationId": conversation_id, "callType": "audio"},
        )

        assert relay.sent == []

    async def test_participant_can_start_a_call(
        self, client: httpx.AsyncClient, db: AsyncSession, relay: RecordingManager
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        await CallService(db).relay_signal(
            sender_id=alice.id,
            event_type=EventType.CALL_START,
            payload={"conversationId": conversation_id, "callType": "video"},
        )

        assert relay.recipients == [bob.id]
        assert relay.sent[0][1].type is EventType.CALL_START

    async def test_signal_without_a_conversation_id_is_dropped(
        self, client: httpx.AsyncClient, db: AsyncSession, relay: RecordingManager
    ) -> None:
        """Removes the ability to address a bare user id, which was the abuse path."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        await open_direct(alice, bob)

        await CallService(db).relay_signal(
            sender_id=alice.id,
            event_type=EventType.CALL_START,
            payload={"toUserId": bob.id, "callType": "audio"},
        )

        assert relay.sent == []

    async def test_member_who_left_a_group_cannot_signal_into_it(
        self, client: httpx.AsyncClient, db: AsyncSession, relay: RecordingManager
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Standup", [bob, carol])
        await bob.post(f"/api/v1/conversations/{group_id}/leave")

        await CallService(db).relay_signal(
            sender_id=bob.id,
            event_type=EventType.CALL_START,
            payload={"conversationId": group_id, "callType": "audio"},
        )

        assert relay.sent == []


class TestDirectedTargetGate:
    async def test_directed_signal_reaches_only_the_named_participant(
        self, client: httpx.AsyncClient, db: AsyncSession, relay: RecordingManager
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Standup", [bob, carol])

        await CallService(db).relay_signal(
            sender_id=alice.id,
            event_type=EventType.CALL_SIGNAL,
            payload={"conversationId": group_id, "toUserId": carol.id, "sdp": "v=0"},
        )

        assert relay.recipients == [carol.id]

    async def test_directed_signal_to_an_outsider_is_dropped(
        self, client: httpx.AsyncClient, db: AsyncSession, relay: RecordingManager
    ) -> None:
        """A valid conversation must not be usable as a relay to arbitrary users."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        outsider = await make_actor(client, "outsider")
        conversation_id = await open_direct(alice, bob)

        await CallService(db).relay_signal(
            sender_id=alice.id,
            event_type=EventType.CALL_SIGNAL,
            payload={
                "conversationId": conversation_id,
                "toUserId": outsider.id,
                "sdp": "v=0",
            },
        )

        assert relay.sent == []

    async def test_group_call_without_a_target_fans_out_to_everyone_else(
        self, client: httpx.AsyncClient, db: AsyncSession, relay: RecordingManager
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Standup", [bob, carol])

        await CallService(db).relay_signal(
            sender_id=alice.id,
            event_type=EventType.CALL_START,
            payload={"conversationId": group_id, "callType": "audio"},
        )

        assert sorted(relay.recipients) == sorted([bob.id, carol.id])
        assert alice.id not in relay.recipients


class TestBlockingGate:
    async def test_you_cannot_call_someone_who_blocked_you(
        self, client: httpx.AsyncClient, db: AsyncSession, relay: RecordingManager
    ) -> None:
        """Blocking was entirely bypassable via calls, which is a harassment vector."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await bob.post(f"/api/v1/contacts/{alice.id}/block")

        await CallService(db).relay_signal(
            sender_id=alice.id,
            event_type=EventType.CALL_START,
            payload={"conversationId": conversation_id, "callType": "audio"},
        )

        assert relay.sent == []

    async def test_you_cannot_call_someone_you_blocked(
        self, client: httpx.AsyncClient, db: AsyncSession, relay: RecordingManager
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)
        await alice.post(f"/api/v1/contacts/{bob.id}/block")

        await CallService(db).relay_signal(
            sender_id=alice.id,
            event_type=EventType.CALL_START,
            payload={"conversationId": conversation_id, "callType": "audio"},
        )

        assert relay.sent == []

    async def test_blocking_does_not_break_group_calls(
        self, client: httpx.AsyncClient, db: AsyncSession, relay: RecordingManager
    ) -> None:
        """Consistent with the send path: a block is about 1:1 contact."""
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        carol = await make_actor(client, "carol")
        group_id = await create_group(alice, "Standup", [bob, carol])
        await bob.post(f"/api/v1/contacts/{alice.id}/block")

        await CallService(db).relay_signal(
            sender_id=alice.id,
            event_type=EventType.CALL_START,
            payload={"conversationId": group_id, "callType": "audio"},
        )

        assert sorted(relay.recipients) == sorted([bob.id, carol.id])


class TestPayloadHandling:
    async def test_client_cannot_spoof_the_sender_identity(
        self, client: httpx.AsyncClient, db: AsyncSession, relay: RecordingManager
    ) -> None:
        """`fromUserId` is server-attested and must survive a colliding payload key.

        Previously the relay spread `**payload` into a call that already passed
        `fromUserId`, so this exact frame raised
        `TypeError: got multiple values for keyword argument 'fromUserId'`.
        """
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        await CallService(db).relay_signal(
            sender_id=alice.id,
            event_type=EventType.CALL_START,
            payload={
                "conversationId": conversation_id,
                "fromUserId": "01IMPERSONATED",
                "fromUser": {"id": "01IMPERSONATED", "displayName": "Not Alice"},
                "callType": "audio",
            },
        )

        assert len(relay.sent) == 1
        forwarded = relay.sent[0][1].payload
        assert forwarded["fromUserId"] == alice.id
        assert forwarded["fromUser"]["displayName"] == "Alice"

    async def test_unknown_payload_keys_are_not_relayed(
        self, client: httpx.AsyncClient, db: AsyncSession, relay: RecordingManager
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        await CallService(db).relay_signal(
            sender_id=alice.id,
            event_type=EventType.CALL_SIGNAL,
            payload={
                "conversationId": conversation_id,
                "sdp": "v=0",
                "injectedHtml": "<script>alert(1)</script>",
                "adminOverride": True,
            },
        )

        forwarded = relay.sent[0][1].payload
        assert forwarded["sdp"] == "v=0"
        assert "injectedHtml" not in forwarded
        assert "adminOverride" not in forwarded

    async def test_oversized_signal_is_dropped(
        self, client: httpx.AsyncClient, db: AsyncSession, relay: RecordingManager
    ) -> None:
        alice = await make_actor(client, "alice")
        bob = await make_actor(client, "bob")
        conversation_id = await open_direct(alice, bob)

        await CallService(db).relay_signal(
            sender_id=alice.id,
            event_type=EventType.CALL_SIGNAL,
            payload={"conversationId": conversation_id, "sdp": "x" * 200_000},
        )

        assert relay.sent == []
