"""Small cross-cutting helpers: identifiers, clocks and text utilities."""

from __future__ import annotations

from datetime import datetime, timezone

from ulid import ULID


def new_ulid(occurred_at: datetime | None = None) -> str:
    """Generate a 26-char ULID string used as a primary key.

    ULIDs are used instead of UUIDs because their leading 48 bits are a
    millisecond timestamp, which makes them *lexicographically sortable by
    creation time*. That single property means message pagination can use a
    plain keyset cursor (`WHERE id < :cursor ORDER BY id DESC`) with no extra
    sequence column, and merging a REST page with live socket events after a
    reconnect is a trivial sort-by-id.
    """
    if occurred_at is not None:
        return str(ULID.from_timestamp(occurred_at.timestamp()))
    return str(ULID())


def utcnow() -> datetime:
    """Timezone-aware current time. Always use this instead of datetime.now()."""
    return datetime.now(timezone.utc)


def direct_conversation_key(user_id_a: str, user_id_b: str) -> str:
    """Build the canonical key for a 1:1 conversation between two users.

    Sorting the two ids before joining makes the key order-independent, so a
    UNIQUE index on it turns "there is at most one DM per pair of users" into a
    database guarantee rather than something the application has to remember to
    check on every code path.
    """
    first, second = sorted((user_id_a, user_id_b))
    return f"{first}:{second}"


def truncate(text: str, limit: int) -> str:
    """Trim text to `limit` characters, appending an ellipsis when shortened."""
    text = text.strip()
    if len(text) <= limit:
        return text
    return text[: limit - 1].rstrip() + "\u2026"
