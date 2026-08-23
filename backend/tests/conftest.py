"""Shared pytest fixtures.

Tests run against an in-memory SQLite database created from the model metadata.
`StaticPool` plus a single shared connection is required for `:memory:` -- each
new connection would otherwise get its own empty database.
"""

from __future__ import annotations

import os
import tempfile
from collections.abc import AsyncGenerator
from pathlib import Path

os.environ.setdefault("ENVIRONMENT", "test")

# Point the *module-level* engine at a throwaway database before app.core.config
# is imported anywhere.
#
# Why this is load-bearing: most tests inject a session by overriding the get_db
# dependency, but three code paths deliberately bypass dependencies and use
# `SessionFactory` directly -- the WebSocket route, the link-preview task and the
# disappearing sweeper -- because they outlive a request. Anything that boots the
# app's lifespan (Starlette's TestClient does) therefore starts the sweeper
# against whatever DATABASE_URL says. Without this override that is the developer's
# real `vellum.db`, and the sweeper will happily purge genuinely expired seed data
# and delete orphaned uploads from disk as a side effect of running the tests.
_TEST_DB_DIR = Path(tempfile.gettempdir()) / "vellum-tests"
_TEST_DB_DIR.mkdir(parents=True, exist_ok=True)
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{(_TEST_DB_DIR / 'sidecar.db').as_posix()}"
os.environ.setdefault("UPLOAD_DIR", str(_TEST_DB_DIR / "uploads"))

import httpx  # noqa: E402
import pytest  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app.core import ratelimit  # noqa: E402
from app.db.session import get_db, register_sqlite_pragmas  # noqa: E402
from app.models import Base  # noqa: E402
from app.realtime.presence import presence  # noqa: E402

TEST_DATABASE_URL = "sqlite+aiosqlite:///:memory:"


@pytest.fixture
async def engine() -> AsyncGenerator[AsyncEngine, None]:
    from sqlalchemy.ext.asyncio import create_async_engine

    test_engine = create_async_engine(
        TEST_DATABASE_URL,
        poolclass=StaticPool,
        connect_args={"check_same_thread": False},
    )
    # Same pragmas as production, so FK cascades really are enforced under test.
    register_sqlite_pragmas(test_engine)

    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    yield test_engine

    await test_engine.dispose()


@pytest.fixture
async def session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    return async_sessionmaker(bind=engine, class_=AsyncSession, expire_on_commit=False)


@pytest.fixture
async def db(
    session_factory: async_sessionmaker[AsyncSession],
) -> AsyncGenerator[AsyncSession, None]:
    async with session_factory() as session:
        yield session


@pytest.fixture(autouse=True)
def reset_process_state() -> AsyncGenerator[None, None]:
    """Presence and rate-limit buckets are process-global; leaking either between
    tests causes phantom onlines or spurious 429s once a user id recurs."""
    presence.clear()
    ratelimit.reset()
    yield
    presence.clear()
    ratelimit.reset()


@pytest.fixture
async def client(
    session_factory: async_sessionmaker[AsyncSession],
) -> AsyncGenerator[httpx.AsyncClient, None]:
    """An HTTP client bound to the app with the test database injected.

    ASGITransport calls the app in-process, so there is no real socket, no port
    binding and no flakiness -- but the full middleware/exception-handler stack
    still runs, which is exactly what these tests need to verify.
    """
    from app.main import create_app

    app = create_app()

    async def override_get_db() -> AsyncGenerator[AsyncSession, None]:
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport,
        base_url="http://testserver",
        follow_redirects=True,
    ) as http_client:
        yield http_client

    app.dependency_overrides.clear()
