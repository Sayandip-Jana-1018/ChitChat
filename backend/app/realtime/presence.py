"""In-process registry of which users currently have a live WebSocket.

Presence is *derived from real connection state*, not stored in the database and
not mocked: a user is online exactly while at least one of their sockets is open.
The registry is refcounted per user because one person routinely has several tabs
open, and closing one of them must not make them appear offline to everyone else.

This lives in memory deliberately. Presence is ephemeral and worthless after a
restart -- persisting it would only create the classic bug where everyone appears
permanently online after a crash. The durable half of the story is
`users.last_seen_at`, which is written when a user's *last* socket closes.

Scope: single-process. Horizontally scaling this app would mean replacing this
module with a Redis-backed registry plus a pub/sub fan-out; the interface here is
deliberately narrow so that swap would touch nothing else.
"""

from __future__ import annotations

from collections import defaultdict


class PresenceRegistry:
    def __init__(self) -> None:
        self._connection_counts: defaultdict[str, int] = defaultdict(int)

    def add_connection(self, user_id: str) -> bool:
        """Record a new socket. Returns True if the user just came online."""
        self._connection_counts[user_id] += 1
        return self._connection_counts[user_id] == 1

    def remove_connection(self, user_id: str) -> bool:
        """Drop a socket. Returns True if that was the user's last one."""
        if user_id not in self._connection_counts:
            return False
        self._connection_counts[user_id] -= 1
        if self._connection_counts[user_id] <= 0:
            del self._connection_counts[user_id]
            return True
        return False

    def is_online(self, user_id: str) -> bool:
        return user_id in self._connection_counts

    def connection_count(self, user_id: str) -> int:
        return self._connection_counts.get(user_id, 0)

    def online_user_ids(self) -> set[str]:
        return set(self._connection_counts)

    def clear(self) -> None:
        """Reset. Used by tests and on shutdown."""
        self._connection_counts.clear()


presence = PresenceRegistry()
