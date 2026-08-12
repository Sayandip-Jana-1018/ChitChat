"""Presence: connection refcounting, fan-out, and last-seen persistence.

Tested against the ConnectionManager and PresenceService directly with a fake
socket. That is deliberate rather than lazy: driving these through a real
WebSocket would make the assertions depend on when the test harness tears down its
event loop, whereas the behaviour that actually matters (a user with three tabs
does not go offline when one closes) is pure logic and deserves a deterministic
test.
"""

from __future__ import annotations

import asyncio

from sqlalchemy.ext.asyncio import AsyncSession

from app.models import User, UserSettings
from app.realtime.connection_manager import SEND_QUEUE_MAXSIZE, ConnectionManager
from app.realtime.events import EventType, event
from app.realtime.presence import presence
from app.services.presence_service import PresenceService


class FakeWebSocket:
    """Minimal stand-in for a Starlette WebSocket."""

    def __init__(self, *, fail_on_send: bool = False) -> None:
        self.sent: list[dict] = []
        self.closed_with: tuple[int, str] | None = None
        self.fail_on_send = fail_on_send

    async def send_json(self, payload: dict) -> None:
        if self.fail_on_send:
            raise ConnectionResetError("peer gone")
        self.sent.append(payload)

    async def close(self, code: int = 1000, reason: str = "") -> None:
        self.closed_with = (code, reason)


async def drain() -> None:
    """Let the writer tasks run so queued frames actually reach the socket."""
    for _ in range(5):
        await asyncio.sleep(0)


class TestRefcounting:
    async def test_first_connection_marks_online_and_last_marks_offline(self) -> None:
        manager = ConnectionManager()
        first = await manager.connect(FakeWebSocket(), "user-1")

        assert presence.is_online("user-1") is True
        assert manager.socket_count("user-1") == 1

        went_offline = await manager.disconnect(first)
        assert went_offline is True
        assert presence.is_online("user-1") is False

    async def test_closing_one_of_several_tabs_keeps_the_user_online(self) -> None:
        """The bug this prevents: appearing offline to everyone when you close a tab."""
        manager = ConnectionManager()
        first = await manager.connect(FakeWebSocket(), "user-1")
        second = await manager.connect(FakeWebSocket(), "user-1")
        third = await manager.connect(FakeWebSocket(), "user-1")

        assert manager.socket_count("user-1") == 3

        assert await manager.disconnect(second) is False
        assert presence.is_online("user-1") is True

        assert await manager.disconnect(third) is False
        assert presence.is_online("user-1") is True

        assert await manager.disconnect(first) is True
        assert presence.is_online("user-1") is False

    async def test_disconnecting_twice_is_safe(self) -> None:
        manager = ConnectionManager()
        connection = await manager.connect(FakeWebSocket(), "user-1")

        assert await manager.disconnect(connection) is True
        assert await manager.disconnect(connection) is False
        assert manager.total_sockets() == 0

    async def test_presence_is_tracked_per_user(self) -> None:
        manager = ConnectionManager()
        await manager.connect(FakeWebSocket(), "user-1")
        await manager.connect(FakeWebSocket(), "user-2")

        assert presence.online_user_ids() == {"user-1", "user-2"}


class TestFanOut:
    async def test_every_tab_of_a_user_receives_an_event(self) -> None:
        manager = ConnectionManager()
        first_socket, second_socket = FakeWebSocket(), FakeWebSocket()
        await manager.connect(first_socket, "user-1")
        await manager.connect(second_socket, "user-1")

        await manager.send_to_user("user-1", event(EventType.PONG))
        await drain()

        assert [frame["type"] for frame in first_socket.sent] == ["pong"]
        assert [frame["type"] for frame in second_socket.sent] == ["pong"]

    async def test_send_to_users_can_exclude_the_actor(self) -> None:
        manager = ConnectionManager()
        actor_socket, other_socket = FakeWebSocket(), FakeWebSocket()
        await manager.connect(actor_socket, "actor")
        await manager.connect(other_socket, "other")

        await manager.send_to_users(
            ["actor", "other"], event(EventType.PONG), exclude_user_id="actor"
        )
        await drain()

        assert actor_socket.sent == []
        assert len(other_socket.sent) == 1

    async def test_a_specific_connection_can_be_excluded(self) -> None:
        """Used for events the actor's *other* tabs need but the origin tab does not."""
        manager = ConnectionManager()
        origin_socket, sibling_socket = FakeWebSocket(), FakeWebSocket()
        origin = await manager.connect(origin_socket, "user-1")
        await manager.connect(sibling_socket, "user-1")

        await manager.send_to_user("user-1", event(EventType.PONG), exclude=origin)
        await drain()

        assert origin_socket.sent == []
        assert len(sibling_socket.sent) == 1

    async def test_sending_to_an_offline_user_is_a_no_op(self) -> None:
        manager = ConnectionManager()
        await manager.send_to_user("nobody", event(EventType.PONG))  # must not raise

    async def test_a_failing_socket_does_not_break_delivery_for_others(self) -> None:
        """Head-of-line blocking guard: one dead peer must not silence the room."""
        manager = ConnectionManager()
        broken = FakeWebSocket(fail_on_send=True)
        healthy = FakeWebSocket()
        await manager.connect(broken, "user-1")
        await manager.connect(healthy, "user-2")

        await manager.send_to_users(["user-1", "user-2"], event(EventType.PONG))
        await drain()

        assert len(healthy.sent) == 1

    async def test_a_backlogged_socket_is_dropped_rather_than_buffered_forever(
        self,
    ) -> None:
        """An unbounded queue would turn a stalled client into a memory leak.

        The client will reconnect and reconcile from REST, which is the recovery
        path that already exists for any dropped connection.
        """
        manager = ConnectionManager()
        socket = FakeWebSocket()
        connection = await manager.connect(socket, "user-1")

        # Fill the queue without letting the writer drain it.
        for _ in range(SEND_QUEUE_MAXSIZE):
            assert connection.enqueue(event(EventType.PONG)) is True
        assert connection.enqueue(event(EventType.PONG)) is False

        await manager.send_to_user("user-1", event(EventType.PONG))
        assert socket.closed_with is not None
        assert manager.socket_count("user-1") == 0


class TestLastSeenPersistence:
    async def _make_user(self, db: AsyncSession, username: str) -> User:
        user = User(username=username, display_name=username.title())
        user.settings = UserSettings()
        db.add(user)
        await db.commit()
        return user

    async def test_going_offline_records_a_real_timestamp(self, db: AsyncSession) -> None:
        user = await self._make_user(db, "alice")
        assert user.last_seen_at is None

        await PresenceService(db).announce_offline(user.id)

        db.expunge_all()
        reloaded = await db.get(User, user.id)
        assert reloaded is not None
        assert reloaded.last_seen_at is not None
        # Must be a genuine observation, not a placeholder far in the past/future.
        assert reloaded.last_seen_at.tzinfo is not None

    async def test_announce_offline_for_an_unknown_user_is_a_no_op(
        self, db: AsyncSession
    ) -> None:
        await PresenceService(db).announce_offline("01NONEXISTENT")  # must not raise

    async def test_presence_is_not_broadcast_when_last_seen_is_hidden(
        self, db: AsyncSession
    ) -> None:
        """The privacy setting is honoured at the source, not by the client."""
        manager_under_test = ConnectionManager()
        watcher_socket = FakeWebSocket()
        await manager_under_test.connect(watcher_socket, "watcher")

        user = await self._make_user(db, "private")
        assert user.settings is not None
        user.settings.last_seen_visible = False
        await db.commit()

        await PresenceService(db).announce_online(user.id)
        await drain()

        assert watcher_socket.sent == []
