"""Alembic environment.

Two deviations from the generated template are worth knowing about:

1. The database URL comes from the application settings, not `alembic.ini`, so
   there is exactly one source of truth for it.
2. `render_as_batch=True` is essential for SQLite. SQLite's ALTER TABLE cannot
   drop or alter a column or constraint, so Alembic emulates it by creating a new
   table, copying the rows and swapping them -- "batch mode". Without this flag
   any future migration touching an existing column would simply fail.
"""

import asyncio
from logging.config import fileConfig

from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

from alembic import context
from app.core.config import settings
from app.db.types import UTCDateTime
from app.models import Base  # noqa: F401  (imported for metadata registration)

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

config.set_main_option("sqlalchemy.url", settings.DATABASE_URL)

target_metadata = Base.metadata


def render_item(type_: str, obj: object, autogen_context: object) -> str | bool:
    """Render the app's custom column types using only SQLAlchemy primitives.

    A migration is a permanent historical snapshot of DDL, so it should not
    `import app.*` -- application modules get renamed, moved and deleted, and a
    two-year-old migration must still run. `UTCDateTime` is a TypeDecorator that
    only changes Python-side bind/result handling and emits plain DATETIME DDL,
    so emitting `sa.DateTime()` here is both accurate and durable.
    """
    if type_ == "type" and isinstance(obj, UTCDateTime):
        return "sa.DateTime()"
    return False


def _configure_kwargs() -> dict:
    return {
        "target_metadata": target_metadata,
        # SQLite cannot ALTER columns/constraints; batch mode emulates it by
        # rebuild-and-swap. Required for any future schema change to work at all.
        "render_as_batch": True,
        "compare_type": True,
        "compare_server_default": True,
        "render_item": render_item,
    }


def run_migrations_offline() -> None:
    """Emit SQL to stdout instead of executing it (`alembic upgrade --sql`)."""
    context.configure(
        url=settings.DATABASE_URL,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        **_configure_kwargs(),
    )

    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    context.configure(connection=connection, **_configure_kwargs())

    with context.begin_transaction():
        context.run_migrations()


async def run_async_migrations() -> None:
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)

    await connectable.dispose()


def run_migrations_online() -> None:
    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
