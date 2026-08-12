"""Declarative base, metadata naming conventions and shared model mixins."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, MetaData, String
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from app.core.utils import new_ulid, utcnow
from app.db.types import UTCDateTime

# Deterministic constraint names. Without this, SQLite gets unnamed constraints,
# and Alembic cannot emit ALTER statements for them later (its batch mode needs a
# name to drop/recreate a constraint). Setting a convention up front keeps future
# migrations mechanical instead of hand-written.
NAMING_CONVENTION = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)

    # Map Python annotations to column types once, globally, so every
    # `Mapped[datetime]` automatically gets UTC-safe handling and every
    # `Mapped[dict]` is stored as JSON.
    type_annotation_map = {
        datetime: UTCDateTime,
        dict[str, Any]: JSON,
        list[float]: JSON,
    }

    def __repr__(self) -> str:  # pragma: no cover - debugging aid only
        pk = getattr(self, "id", None)
        return f"<{type(self).__name__} id={pk!r}>"


class ULIDPrimaryKey:
    """Mixin providing a sortable 26-character ULID primary key."""

    id: Mapped[str] = mapped_column(String(26), primary_key=True, default=new_ulid)


class Timestamped:
    """Mixin providing creation/update audit columns."""

    created_at: Mapped[datetime] = mapped_column(default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(default=utcnow, onupdate=utcnow)
