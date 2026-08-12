"""WebSocket handshake and protocol tests.

These are deliberately synchronous: Starlette's TestClient drives the socket from
a background portal with its own event loop, which does not mix with
pytest-asyncio's loop. So the fixtures here build a file-backed database directly
rather than reusing the async ones.

The WS route talks to `SessionFactory` rather than the `get_db` dependency, because
a long-lived socket must not hold a request-scoped session open for hours. That
makes it monkeypatchable, which is how the test database is injected.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from app.core.security import create_access_token, create_ws_ticket
from app.models import Base, User, UserSettings
from app.realtime.presence import presence


def wait_until(predicate: Callable[[], bool], *, timeout: float = 3.0) -> bool:
    """Poll until `predicate` holds.

    Server-side socket teardown (deregistering the connection, persisting
    last_seen) happens in the endpoint's `finally` block, which runs *after* the
    client's context manager has already returned. Asserting immediately would be
    a race, so these tests wait for the observable effect instead of sleeping a
    fixed amount and hoping.
    """
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.02)
    return False


@pytest.fixture
def ws_app(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    """An app instance wired to a temporary file database, plus a seeded user."""
    db_path = tmp_path / "ws.db"

    sync_engine = create_engine(f"sqlite:///{db_path.as_posix()}")

    @event.listens_for(sync_engine, "connect")
    def _fk_on(dbapi_connection, _record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    Base.metadata.create_all(sync_engine)

    with Session(sync_engine) as session:
        user = User(username="alice", display_name="Alice Ferrer")
        user.settings = UserSettings()
        session.add(user)
        session.commit()
        user_id = user.id

    # NullPool matters here: TestClient runs the app on its own event loop, and a
    # pooled aiosqlite connection created on one loop cannot be reused on another
    # ("no active connection"). Not pooling sidesteps the loop affinity entirely,
    # which is fine for a test and irrelevant to production behaviour.
    async_engine = create_async_engine(
        f"sqlite+aiosqlite:///{db_path.as_posix()}", poolclass=NullPool
    )
    factory = async_sessionmaker(bind=async_engine, expire_on_commit=False)

    import app.realtime.ws_router as ws_router

    monkeypatch.setattr(ws_router, "SessionFactory", factory)

    from app.main import create_app

    presence.clear()
    yield create_app(), user_id
    presence.clear()
    sync_engine.dispose()


class TestHandshake:
    def test_connection_without_a_ticket_is_rejected(self, ws_app) -> None:
        app, _ = ws_app
        with TestClient(app) as client:
            with pytest.raises(Exception):
                with client.websocket_connect("/ws"):
                    pass

    def test_invalid_ticket_is_rejected(self, ws_app) -> None:
        from starlette.websockets import WebSocketDisconnect

        app, _ = ws_app
        with TestClient(app) as client:
            with pytest.raises(WebSocketDisconnect) as exc:
                with client.websocket_connect("/ws?ticket=garbage") as socket:
                    socket.receive_json()
            assert exc.value.code == 1008

    def test_an_access_token_cannot_be_used_as_a_ticket(self, ws_app) -> None:
        """Token-type confusion: both are signed with the same key."""
        from starlette.websockets import WebSocketDisconnect

        app, user_id = ws_app
        access = create_access_token(user_id)
        with TestClient(app) as client:
            with pytest.raises(WebSocketDisconnect) as exc:
                with client.websocket_connect(f"/ws?ticket={access}") as socket:
                    socket.receive_json()
            assert exc.value.code == 1008

    def test_valid_ticket_connects_and_receives_ready(self, ws_app) -> None:
        app, user_id = ws_app
        ticket = create_ws_ticket(user_id)
        with TestClient(app) as client:
            with client.websocket_connect(f"/ws?ticket={ticket}") as socket:
                frame = socket.receive_json()
                assert frame["type"] == "ready"
                assert frame["payload"]["userId"] == user_id
                assert "ts" in frame

    def test_ticket_for_a_deleted_account_is_rejected(self, ws_app) -> None:
        from starlette.websockets import WebSocketDisconnect

        app, _ = ws_app
        ticket = create_ws_ticket("01DOESNOTEXIST")
        with TestClient(app) as client:
            with pytest.raises(WebSocketDisconnect):
                with client.websocket_connect(f"/ws?ticket={ticket}") as socket:
                    socket.receive_json()


class TestProtocol:
    def test_ping_is_answered_with_pong(self, ws_app) -> None:
        app, user_id = ws_app
        ticket = create_ws_ticket(user_id)
        with TestClient(app) as client:
            with client.websocket_connect(f"/ws?ticket={ticket}") as socket:
                assert socket.receive_json()["type"] == "ready"
                socket.send_json({"type": "ping", "payload": {}})
                assert socket.receive_json()["type"] == "pong"

    def test_unknown_event_type_returns_an_error_without_closing(self, ws_app) -> None:
        """A newer client must degrade, not thrash reconnects."""
        app, user_id = ws_app
        ticket = create_ws_ticket(user_id)
        with TestClient(app) as client:
            with client.websocket_connect(f"/ws?ticket={ticket}") as socket:
                socket.receive_json()
                socket.send_json({"type": "future.feature", "payload": {}})
                frame = socket.receive_json()
                assert frame["type"] == "error"

                # The socket is still usable.
                socket.send_json({"type": "ping", "payload": {}})
                assert socket.receive_json()["type"] == "pong"

    def test_server_only_events_cannot_be_sent_by_a_client(self, ws_app) -> None:
        """A client must not be able to forge, say, a presence update."""
        app, user_id = ws_app
        ticket = create_ws_ticket(user_id)
        with TestClient(app) as client:
            with client.websocket_connect(f"/ws?ticket={ticket}") as socket:
                socket.receive_json()
                socket.send_json(
                    {"type": "presence.update", "payload": {"userId": "someone", "isOnline": True}}
                )
                frame = socket.receive_json()
                assert frame["type"] == "error"
                assert "cannot be sent by a client" in frame["payload"]["detail"]


class TestConnectionRegistration:
    def test_connecting_registers_presence_for_the_duration_of_the_socket(
        self, ws_app
    ) -> None:
        """Presence is live socket state, not a stored flag.

        Only the "becomes online" half is asserted through the real socket here.
        Teardown is verified in `test_presence.py` against the ConnectionManager
        directly, because Starlette's TestClient does not run the endpoint's
        `finally` block until its portal shuts down -- making a disconnect
        assertion here a test of the harness rather than of this app.
        """
        app, user_id = ws_app
        with TestClient(app) as client:
            assert presence.is_online(user_id) is False
            with client.websocket_connect(f"/ws?ticket={create_ws_ticket(user_id)}") as socket:
                socket.receive_json()
                assert presence.is_online(user_id) is True

    def test_two_tabs_are_both_registered(self, ws_app) -> None:
        app, user_id = ws_app
        with TestClient(app) as client:
            with client.websocket_connect(f"/ws?ticket={create_ws_ticket(user_id)}") as first:
                first.receive_json()
                with client.websocket_connect(
                    f"/ws?ticket={create_ws_ticket(user_id)}"
                ) as second:
                    second.receive_json()
                    assert presence.connection_count(user_id) == 2
                    assert wait_until(lambda: presence.connection_count(user_id) == 2)
