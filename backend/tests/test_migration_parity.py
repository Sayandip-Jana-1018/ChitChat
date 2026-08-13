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


def _run_migrations(db_path: Path) -> dict[str, set[str]]:
    """Apply every migration to a throwaway file DB and return its shape."""
    config = Config(str(BACKEND_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
    url = f"sqlite+aiosqlite:///{db_path.as_posix()}"
    config.set_main_option("sqlalchemy.url", url)
    # env.py reads settings.DATABASE_URL, so point it at the temp file too.
    import app.core.config as config_module

    original = config_module.settings.DATABASE_URL
    config_module.settings.DATABASE_URL = url
    try:
        command.upgrade(config, "head")
    finally:
        config_module.settings.DATABASE_URL = original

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
    """The README and plan both state 15 tables; keep that claim honest."""
    assert len(Base.metadata.sorted_tables) == 15
