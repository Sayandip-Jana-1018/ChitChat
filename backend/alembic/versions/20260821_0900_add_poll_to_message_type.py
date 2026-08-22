"""widen the messages.type CHECK constraint to allow 'poll'

`MessageType.POLL` was added to the model but no migration ever widened the
constraint, so a database built from migrations rejected every poll:

    CHECK constraint failed: ck_messages_messagetype

This went unnoticed because the application was calling
`Base.metadata.create_all` on boot, which builds tables from the models and so
happened to include 'poll'. That masking is removed in the same change as this
migration (see app/main.py lifespan and scripts/entrypoint.sh), which makes
migrations the real deploy mechanism -- and therefore makes this fix load-bearing.

SQLite cannot ALTER or DROP a CHECK constraint, so batch mode rebuilds the table:
create a new one with the widened constraint, copy the rows, swap it in. Alembic
is configured with render_as_batch=True in alembic/env.py, and the naming
convention gives the constraint the stable name we reference here.

Revision ID: 9d1c4b7ef203
Revises: 7c8f2a93e5b2
Create Date: 2026-08-21 09:00:00.000000
"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "9d1c4b7ef203"
down_revision: Union[str, Sequence[str], None] = "7c8f2a93e5b2"
branch_labels = None
depends_on = None

# The bare name only. `alembic/env.py` sets a metadata naming convention of
# "ck_%(table_name)s_%(constraint_name)s", and batch operations apply it to
# whatever is passed here -- so passing the fully-rendered "ck_messages_messagetype"
# produces "ck_messages_ck_messages_messagetype" and the drop fails with
# "No such constraint". SQLAlchemy derives this value from the enum class name,
# hence "messagetype" rather than "message_type".
CONSTRAINT_NAME = "messagetype"

# Keep in sync with app.models.enums.MessageType. The regression test
# tests/test_migration_parity.py::test_every_message_type_is_accepted inserts one
# row per member against a migrated database, so a future member added to the
# enum without a migration fails the suite instead of failing in production.
NEW_VALUES = ("text", "image", "file", "voice", "poll", "system")
OLD_VALUES = ("text", "image", "file", "voice", "system")


def _condition(values: Sequence[str]) -> str:
    rendered = ", ".join(f"'{value}'" for value in values)
    return f"type IN ({rendered})"


def upgrade() -> None:
    with op.batch_alter_table("messages", schema=None) as batch_op:
        batch_op.drop_constraint(CONSTRAINT_NAME, type_="check")
        batch_op.create_check_constraint(CONSTRAINT_NAME, _condition(NEW_VALUES))


def downgrade() -> None:
    # Any existing poll messages would violate the narrowed constraint, so remove
    # them first. Downgrades are destructive by nature here; that is preferable to
    # a migration that cannot run.
    op.execute(sa.text("DELETE FROM messages WHERE type = 'poll'"))
    with op.batch_alter_table("messages", schema=None) as batch_op:
        batch_op.drop_constraint(CONSTRAINT_NAME, type_="check")
        batch_op.create_check_constraint(CONSTRAINT_NAME, _condition(OLD_VALUES))
