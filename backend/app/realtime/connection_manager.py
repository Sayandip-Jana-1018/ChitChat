"""WebSocket fan-out.

Design decisions
----------------
**Keyed by user, not by socket.** One person commonly has several tabs open, and
every one of them must see the same events. So the manager maps
`user_id -> set[Connection]` and all sends address *users*; callers never hold a
socket.

**A writer task per connection.** Naively awaiting `websocket.send_json()` inside
a broadcast loop means one slow or half-dead client stalls delivery for everyone
else in the conversation -- head-of-line blocking that shows up as "messages are
laggy for everybody when one person's laptop sleeps". Instead each connection owns
a bounded queue drained by its own task; a client that cannot keep up gets dropped
rather than degrading the room.

**Bounded queues.** An unbounded queue turns a stalled client into a memory leak.
On overflow the connection is closed: the client will reconnect and reconcile from
REST, which is exactly the recovery path that already exists.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from dataclasses import dataclass, field

from fastapi import WebSocket

from app.realtime.events import Event, EventType, event
from app.realtime.presence import presence

logger = logging.getLogger("vellum.realtime")

# Enough to absorb a burst of history/backfill without letting a dead socket
# accumulate unbounded memory.
SEND_QUEUE_MAXSIZE = 256


@dataclass(eq=False)
class Connection:
    """One open socket, with its own outbound queue and writer task."""

    websocket: WebSocket
    user_id: str
    queue: asyncio.Queue[Event | None] = field(
        default_factory=lambda: asyncio.Queue(maxsize=SEND_QUEUE_MAXSIZE)
    )
    writer: asyncio.Task[None] | None = None

    async def run_writer(self) -> None:
        """Drain the queue until a sentinel (None) arrives or the socket dies."""
        try:
            while True:
                item = await self.queue.get()
                if item is None:
                    return
                await self.websocket.send_json(item.dump())
        except (asyncio.CancelledError, RuntimeError):
            raise
        except Exception:
            # A send failure means the peer is gone; the reader loop will notice
            # and clean up. Logged at debug because it is entirely routine.
            logger.debug("Send failed for user %s; socket will be reaped", self.user_id)

    def enqueue(self, message: Event | None) -> bool:
        """Queue a frame. Returns False when the client is too far behind."""
        try:
            self.queue.put_nowait(message)
            return True
        except asyncio.QueueFull:
            return False


class ConnectionManager:
    def __init__(self) -> None:
        self._connections: dict[str, set[Connection]] = {}
        self._lock = asyncio.Lock()

    # ------------------------------------------------------------------
    # Lifecycle
    # ------------------------------------------------------------------
    async def connect(self, websocket: WebSocket, user_id: str) -> Connection:
        """Register an already-accepted socket. Returns True-ish connection."""
        connection = Connection(websocket=websocket, user_id=user_id)
        connection.writer = asyncio.create_task(connection.run_writer())

        async with self._lock:
            self._connections.setdefault(user_id, set()).add(connection)

        became_online = presence.add_connection(user_id)
        logger.info(
            "socket connected user=%s sockets=%d first=%s",
            user_id,
            presence.connection_count(user_id),
            became_online,
        )
        return connection

    async def disconnect(self, connection: Connection) -> bool:
        """Deregister a socket. Returns True if the user is now fully offline."""
        async with self._lock:
            sockets = self._connections.get(connection.user_id)
            if sockets is not None:
                sockets.discard(connection)
                if not sockets:
                    del self._connections[connection.user_id]

        connection.enqueue(None)  # let the writer finish cleanly
        if connection.writer is not None:
            connection.writer.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await connection.writer

        went_offline = presence.remove_connection(connection.user_id)
        logger.info(
            "socket disconnected user=%s remaining=%d offline=%s",
            connection.user_id,
            presence.connection_count(connection.user_id),
            went_offline,
        )
        return went_offline

    # ------------------------------------------------------------------
    # Sending
    # ------------------------------------------------------------------
    async def send_to_user(
        self,
        user_id: str,
        message: Event,
        *,
        exclude: Connection | None = None,
    ) -> None:
        for connection in list(self._connections.get(user_id, ())):
            if connection is exclude:
                continue
            if not connection.enqueue(message):
                logger.warning(
                    "Dropping backlogged socket for user %s (queue full)", user_id
                )
                await self._force_close(connection)

    async def send_to_users(
        self,
        user_ids: list[str] | set[str],
        message: Event,
        *,
        exclude_user_id: str | None = None,
        exclude: Connection | None = None,
    ) -> None:
        """Fan out to many users at once.

        `exclude_user_id` skips the actor (who already has the result of their own
        REST call), while `exclude` skips only the originating *tab* -- used for
        events the actor's other tabs still need, e.g. pin/mute state.
        """
        for user_id in set(user_ids):
            if exclude_user_id is not None and user_id == exclude_user_id:
                continue
            await self.send_to_user(user_id, message, exclude=exclude)

    async def _force_close(self, connection: Connection) -> None:
        with contextlib.suppress(Exception):
            await connection.websocket.close(code=1011, reason="Client too slow")
        await self.disconnect(connection)

    # ------------------------------------------------------------------
    # Introspection (used by tests and the health endpoint)
    # ------------------------------------------------------------------
    def socket_count(self, user_id: str) -> int:
        return len(self._connections.get(user_id, ()))

    def total_sockets(self) -> int:
        return sum(len(sockets) for sockets in self._connections.values())

    async def close_all(self) -> None:
        """Shut every socket down on application shutdown."""
        for sockets in list(self._connections.values()):
            for connection in list(sockets):
                with contextlib.suppress(Exception):
                    await connection.websocket.close(code=1001, reason="Server shutting down")
                await self.disconnect(connection)

    async def broadcast_error(self, connection: Connection, detail: str) -> None:
        connection.enqueue(event(EventType.ERROR, detail=detail))


manager = ConnectionManager()
