"""Custom SQLAlchemy column types."""

from __future__ import annotations

from datetime import datetime, timezone
from enum import StrEnum
from typing import Any

from sqlalchemy import DateTime, Dialect, Enum
from sqlalchemy.types import TypeDecorator


def str_enum(enum_cls: type[StrEnum], length: int = 32) -> Enum:
    """Persist a StrEnum by its *value*, as a VARCHAR + CHECK constraint.

    Two non-obvious details, both of which are silent-corruption traps:

    1. SQLAlchemy's ``Enum`` stores the member **name** by default, not its
       value. For ``ConversationType.DIRECT = "direct"`` that means the column
       would contain ``'DIRECT'`` -- which quietly breaks any hand-written CHECK
       constraint comparing against ``'direct'``, and leaks Python naming into
       the database and every JSON payload. ``values_callable`` fixes it.
    2. ``native_enum=False`` keeps this portable: SQLite has no ENUM type, so the
       column is a plain VARCHAR that stays readable in any SQLite browser.
    3. ``create_constraint=True`` is *not* the SQLAlchemy 2.0 default. Without it
       the value set is documentation only and the column would happily accept
       ``'banana'``. Turning it on emits a real ``CHECK ... IN (...)``, which is
       consistent with the rest of this schema pushing invariants into the
       database rather than trusting every call site.
    """
    return Enum(
        enum_cls,
        native_enum=False,
        create_constraint=True,
        length=length,
        values_callable=lambda cls: [member.value for member in cls],
    )


class UTCDateTime(TypeDecorator[datetime]):
    """A DateTime column that is always timezone-aware UTC in Python.

    SQLite has no native timestamp type: SQLAlchemy stores datetimes as ISO
    strings and its parser returns *naive* objects, silently dropping tzinfo.
    That is a nasty trap for a chat app -- a naive ISO string sent to the browser
    is interpreted by `new Date()` as local time, so message timestamps would
    drift by the client's UTC offset.

    This decorator normalises both directions: values are converted to UTC and
    stored naive (so string comparison in SQL still orders correctly), and are
    re-tagged as UTC on the way out. Every datetime in the app is therefore
    aware, and Pydantic serialises it with an explicit `+00:00`.
    """

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect: Dialect) -> datetime | None:
        if value is None:
            return None
        if value.tzinfo is None:
            # Treat naive input as UTC rather than guessing the server's zone.
            return value
        return value.astimezone(timezone.utc).replace(tzinfo=None)

    def process_result_value(self, value: Any, dialect: Dialect) -> datetime | None:
        if value is None:
            return None
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)
