"""add pinned_messages, starred_messages, and poll_votes tables

Revision ID: 7c8f2a93e5b2
Revises: 6b9e1f72c4d1
Create Date: 2026-08-14 12:00:00.000000
"""

from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


revision: str = "7c8f2a93e5b2"
down_revision: Union[str, Sequence[str], None] = "6b9e1f72c4d1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 1. pinned_messages
    op.create_table(
        "pinned_messages",
        sa.Column("conversation_id", sa.String(length=26), nullable=False),
        sa.Column("message_id", sa.String(length=26), nullable=False),
        sa.Column("pinned_by_id", sa.String(length=26), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("id", sa.String(length=26), nullable=False),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], name=op.f("fk_pinned_messages_conversation_id_conversations"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["message_id"], ["messages.id"], name=op.f("fk_pinned_messages_message_id_messages"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["pinned_by_id"], ["users.id"], name=op.f("fk_pinned_messages_pinned_by_id_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_pinned_messages")),
        sa.UniqueConstraint("conversation_id", "message_id", name=op.f("uq_pinned_messages_conversation_id")),
    )
    with op.batch_alter_table("pinned_messages", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_pinned_messages_conversation_id"), ["conversation_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_pinned_messages_message_id"), ["message_id"], unique=False)

    # 2. starred_messages
    op.create_table(
        "starred_messages",
        sa.Column("user_id", sa.String(length=26), nullable=False),
        sa.Column("message_id", sa.String(length=26), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("id", sa.String(length=26), nullable=False),
        sa.ForeignKeyConstraint(["message_id"], ["messages.id"], name=op.f("fk_starred_messages_message_id_messages"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_starred_messages_user_id_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_starred_messages")),
        sa.UniqueConstraint("user_id", "message_id", name=op.f("uq_starred_messages_user_id")),
    )
    with op.batch_alter_table("starred_messages", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_starred_messages_message_id"), ["message_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_starred_messages_user_id"), ["user_id"], unique=False)

    # 3. poll_votes
    op.create_table(
        "poll_votes",
        sa.Column("message_id", sa.String(length=26), nullable=False),
        sa.Column("user_id", sa.String(length=26), nullable=False),
        sa.Column("option_index", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("id", sa.String(length=26), nullable=False),
        sa.ForeignKeyConstraint(["message_id"], ["messages.id"], name=op.f("fk_poll_votes_message_id_messages"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("fk_poll_votes_user_id_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_poll_votes")),
        sa.UniqueConstraint("message_id", "user_id", name=op.f("uq_poll_votes_message_id")),
    )
    with op.batch_alter_table("poll_votes", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_poll_votes_message_id"), ["message_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_poll_votes_user_id"), ["user_id"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("poll_votes", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_poll_votes_user_id"))
        batch_op.drop_index(batch_op.f("ix_poll_votes_message_id"))
    op.drop_table("poll_votes")

    with op.batch_alter_table("starred_messages", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_starred_messages_user_id"))
        batch_op.drop_index(batch_op.f("ix_starred_messages_message_id"))
    op.drop_table("starred_messages")

    with op.batch_alter_table("pinned_messages", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_pinned_messages_message_id"))
        batch_op.drop_index(batch_op.f("ix_pinned_messages_conversation_id"))
    op.drop_table("pinned_messages")
