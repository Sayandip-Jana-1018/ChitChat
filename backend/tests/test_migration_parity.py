"""Guards that the Alembic migration and the ORM models never drift apart.

A schema defined twice (models + migrations) is a schema that will eventually
disagree. `alembic upgrade head` on an empty database must produce exactly the
tables the models describe, so this test builds both and diffs them.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from app.models import Base

BACKEND_ROOT = Path(__file__).resolve().parent.parent


# The revision immediately before the poll-enum migration (9d1c4b7ef203). Seeding
# rows at this point and then upgrading over it is how the batch table rebuild is
# exercised against real data rather than an empty table.
_REVISION_BEFORE_POLL_ENUM = "7c8f2a93e5b2"


def _upgrade(db_path: Path, revision: str) -> None:
    """Run `alembic upgrade <revision>` against a throwaway file DB, synchronously.

    env.py reads settings.DATABASE_URL and calls asyncio.run() internally, so this
    points settings at the temp file for the duration and must not be invoked from
    inside a running event loop (hence the sync tests below).
    """
    config = Config(str(BACKEND_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
    url = f"sqlite+aiosqlite:///{db_path.as_posix()}"
    config.set_main_option("sqlalchemy.url", url)

    import app.core.config as config_module

    original = config_module.settings.DATABASE_URL
    config_module.settings.DATABASE_URL = url
    try:
        command.upgrade(config, revision)
    finally:
        config_module.settings.DATABASE_URL = original


def _run_migrations(db_path: Path) -> dict[str, set[str]]:
    """Apply every migration to a throwaway file DB and return its shape."""
    _upgrade(db_path, "head")

    sync_engine = create_engine(f"sqlite:///{db_path.as_posix()}")
    try:
        inspector = inspect(sync_engine)
        return {
            table: {column["name"] for column in inspector.get_columns(table)}
            for table in inspector.get_table_names()
            if table != "alembic_version"
        }
    finally:
        sync_engine.dispose()


def _model_shape() -> dict[str, set[str]]:
    return {
        table.name: {column.name for column in table.columns}
        for table in Base.metadata.sorted_tables
    }


@pytest.mark.filterwarnings("ignore::DeprecationWarning")
def test_migration_matches_models(tmp_path: Path) -> None:
    db_path = tmp_path / "parity.db"
    # This test is deliberately synchronous: alembic's command layer calls
    # asyncio.run() inside env.py, which would explode if invoked from within an
    # already-running pytest-asyncio event loop.
    migrated = _run_migrations(db_path)
    expected = _model_shape()

    assert set(migrated) == set(expected), (
        "Tables differ between migration and models: "
        f"missing={set(expected) - set(migrated)} extra={set(migrated) - set(expected)}"
    )
    for table, columns in expected.items():
        assert migrated[table] == columns, f"Columns differ for {table!r}"


def test_model_count_is_documented() -> None:
    """Keep table count claim honest (18 models)."""
    assert len(Base.metadata.sorted_tables) == 18


@pytest.mark.filterwarnings("ignore::DeprecationWarning")
def test_every_message_type_is_accepted_by_the_migrated_schema(tmp_path: Path) -> None:
    """Every `MessageType` member must be insertable into a migrated database.

    This is the test that was missing. `test_migration_matches_models` above only
    diffs tables and columns, so when `MessageType.POLL` was added to the model
    without widening the CHECK constraint, nothing failed -- and the breakage was
    invisible locally because the app was calling `create_all` (which builds from
    the models) instead of running migrations. A fresh production database
    rejected every poll with:

        CHECK constraint failed: ck_messages_messagetype

    Asserting on *behaviour* (can I store this value?) rather than on structure
    catches the whole class of enum-widening drift, for any `str_enum()` column.
    """
    import sqlite3

    from app.models.enums import MessageType

    db_path = tmp_path / "enum-check.db"
    _run_migrations(db_path)

    connection = sqlite3.connect(db_path)
    connection.execute("PRAGMA foreign_keys=ON")
    now = "2026-08-21 09:00:00"
    try:
        connection.execute(
            "INSERT INTO users (id, display_name, username, created_at, updated_at)"
            " VALUES ('01USER','Tester','tester',?,?)",
            (now, now),
        )
        connection.execute(
            "INSERT INTO conversations (id, type, direct_key, created_by,"
            " disappearing_seconds, last_activity_at, created_at, updated_at)"
            " VALUES ('01CONV','direct','01USER:01USER','01USER',0,?,?,?)",
            (now, now, now),
        )

        rejected: list[str] = []
        for index, message_type in enumerate(MessageType):
            # The `system_shape` CHECK requires system messages to carry an event
            # and ordinary messages to carry a sender, so the row shape differs.
            is_system = message_type is MessageType.SYSTEM
            try:
                connection.execute(
                    "INSERT INTO messages (id, conversation_id, sender_id, type, body,"
                    " system_event, is_edited, deleted_for_everyone, created_at, updated_at)"
                    " VALUES (?,'01CONV',?,?,'probe',?,0,0,?,?)",
                    (
                        f"01MSG{index:020d}",
                        None if is_system else "01USER",
                        message_type.value,
                        "group_created" if is_system else None,
                        now,
                        now,
                    ),
                )
            except sqlite3.IntegrityError as exc:
                rejected.append(f"{message_type.value} ({exc})")
        connection.commit()
    finally:
        connection.close()

    assert not rejected, (
        "The migrated schema rejects MessageType value(s) that the models allow: "
        + "; ".join(rejected)
        + ". Add a migration widening the CHECK constraint."
    )


@pytest.mark.filterwarnings("ignore::DeprecationWarning")
def test_poll_enum_migration_preserves_existing_data(tmp_path: Path) -> None:
    """The poll-enum migration rebuilds the `messages` table; data must survive it.

    SQLite cannot ALTER a CHECK constraint, so 9d1c4b7ef203 runs in batch mode:
    create a new `messages` table with the widened constraint, copy every row
    across, drop the old one, rename. That copy step is the risk. If it ever loses
    a column mapping or a foreign-keyed child, a routine "widen a constraint"
    migration silently deletes message history the first time it runs on a
    populated production database -- and the empty-database parity tests above
    would never notice.

    So this seeds a message and a receipt (a child with an ON DELETE CASCADE
    foreign key into `messages`) at the revision *before* the migration, upgrades
    over it, and asserts both rows and all foreign keys are intact -- and that the
    table now accepts a poll, which is the whole point of the migration.
    """
    import sqlite3

    db_path = tmp_path / "populated.db"
    _upgrade(db_path, _REVISION_BEFORE_POLL_ENUM)

    now = "2026-08-21 09:00:00"
    connection = sqlite3.connect(db_path)
    connection.execute("PRAGMA foreign_keys=ON")
    try:
        connection.execute(
            "INSERT INTO users (id, display_name, username, created_at, updated_at)"
            " VALUES ('01USER','Tester','tester',?,?)",
            (now, now),
        )
        connection.execute(
            "INSERT INTO conversations (id, type, direct_key, created_by,"
            " disappearing_seconds, last_activity_at, created_at, updated_at)"
            " VALUES ('01CONV','direct','01USER:01USER','01USER',0,?,?,?)",
            (now, now, now),
        )
        connection.execute(
            "INSERT INTO messages (id, conversation_id, sender_id, type, body,"
            " is_edited, deleted_for_everyone, created_at, updated_at)"
            " VALUES ('01MSGKEEP','01CONV','01USER','text','survive me',0,0,?,?)",
            (now, now),
        )
        connection.execute(
            "INSERT INTO message_receipts (id, message_id, user_id, status)"
            " VALUES ('01RCPTKEEP','01MSGKEEP','01USER','sent')"
        )
        connection.commit()
    finally:
        connection.close()

    # Apply the batch-rebuild migration on top of the populated database.
    _upgrade(db_path, "head")

    connection = sqlite3.connect(db_path)
    connection.execute("PRAGMA foreign_keys=ON")
    try:
        # The parent row and its foreign-keyed child both survived the rebuild.
        assert connection.execute(
            "SELECT body FROM messages WHERE id = '01MSGKEEP'"
        ).fetchone() == ("survive me",)
        assert connection.execute(
            "SELECT message_id FROM message_receipts WHERE id = '01RCPTKEEP'"
        ).fetchone() == ("01MSGKEEP",)

        # No dangling foreign keys anywhere after the table swap.
        violations = connection.execute("PRAGMA foreign_key_check").fetchall()
        assert violations == [], f"foreign key violations after migration: {violations}"

        # And the constraint really was widened: a poll now inserts where before it
        # would have been rejected.
        connection.execute(
            "INSERT INTO messages (id, conversation_id, sender_id, type, body,"
            " is_edited, deleted_for_everyone, created_at, updated_at)"
            " VALUES ('01MSGPOLL','01CONV','01USER','poll','{}',0,0,?,?)",
            (now, now),
        )
        connection.commit()
    finally:
        connection.close()
