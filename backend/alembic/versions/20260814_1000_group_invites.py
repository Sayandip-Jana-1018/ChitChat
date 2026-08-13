"""add revocable group invite links

Revision ID: 6b9e1f72c4d1
Revises: 256fba767387
Create Date: 2026-08-14 10:00:00.000000
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "6b9e1f72c4d1"
down_revision: Union[str, Sequence[str], None] = "256fba767387"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "group_invites",
        sa.Column("conversation_id", sa.String(length=26), nullable=False),
        sa.Column("created_by", sa.String(length=26), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("max_uses", sa.Integer(), nullable=True),
        sa.Column("use_count", sa.Integer(), nullable=False),
        sa.Column("revoked", sa.Boolean(), nullable=False),
        sa.Column("id", sa.String(length=26), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["conversation_id"], ["conversations.id"], name=op.f("fk_group_invites_conversation_id_conversations"), ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["created_by"], ["users.id"], name=op.f("fk_group_invites_created_by_users"), ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_group_invites")),
        sa.UniqueConstraint("token_hash", name=op.f("uq_group_invites_token_hash")),
    )
    with op.batch_alter_table("group_invites", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_group_invites_conversation_id"), ["conversation_id"], unique=False)
        batch_op.create_index(batch_op.f("ix_group_invites_expires_at"), ["expires_at"], unique=False)
        batch_op.create_index(batch_op.f("ix_group_invites_revoked"), ["revoked"], unique=False)
        batch_op.create_index(batch_op.f("ix_group_invites_token_hash"), ["token_hash"], unique=True)


def downgrade() -> None:
    with op.batch_alter_table("group_invites", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_group_invites_token_hash"))
        batch_op.drop_index(batch_op.f("ix_group_invites_revoked"))
        batch_op.drop_index(batch_op.f("ix_group_invites_expires_at"))
        batch_op.drop_index(batch_op.f("ix_group_invites_conversation_id"))
    op.drop_table("group_invites")
