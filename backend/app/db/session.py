"""Async engine, session factory and the SQLite pragmas that make the schema real."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from typing import Any

from sqlalchemy import event
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.core.config import settings


def register_sqlite_pragmas(target: AsyncEngine) -> None:
    """Attach a connect-time hook applying the pragmas this schema depends on.

    Exposed as a function (rather than a one-off decorator on the app engine) so
    the test engine gets byte-identical behaviour -- otherwise cascade-delete
    tests would pass against a database where foreign keys are silently disabled,
    which is exactly the bug this hook exists to prevent.
    """

    @event.listens_for(target.sync_engine, "connect")
    def _apply(dbapi_connection: Any, _record: Any) -> None:
        cursor = dbapi_connection.cursor()
        try:
            # SQLite ships with foreign keys OFF. Without this, every
            # ondelete="CASCADE" in the models is decorative and orphan rows
            # accumulate silently. Pragmas are per-connection, so this must run
            # on every new connection rather than once at startup.
            cursor.execute("PRAGMA foreign_keys=ON")
            # WAL lets readers proceed while a write is in flight, which matters
            # when a socket broadcast fans out reads during a message insert.
            # Meaningless (and unsupported) for in-memory databases.
            if ":memory:" not in str(target.url):
                cursor.execute("PRAGMA journal_mode=WAL")
            cursor.execute("PRAGMA synchronous=NORMAL")
            cursor.execute("PRAGMA busy_timeout=5000")
        finally:
            cursor.close()


def create_app_engine(url: str | None = None) -> AsyncEngine:
    engine = create_async_engine(url or settings.DATABASE_URL, echo=False, pool_pre_ping=True)
    register_sqlite_pragmas(engine)
    return engine


engine: AsyncEngine = create_app_engine()

SessionFactory = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    # Keeps ORM objects readable after commit, which the services rely on when
    # they serialise a freshly committed row for socket broadcast.
    expire_on_commit=False,
    autoflush=False,
)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency yielding a request-scoped session.

    Commits are the service layer's responsibility; this wrapper only guarantees
    the connection returns to the pool and rolls back on an unhandled exception.
    """
    async with SessionFactory() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise
