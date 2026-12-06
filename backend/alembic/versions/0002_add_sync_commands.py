"""add sync_commands

Revision ID: 0002_add_sync_commands
Revises: 0001_initial_schema
Create Date: 2026-12-06 12:00:00.000000
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0002_add_sync_commands"
down_revision: Union[str, Sequence[str], None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "sync_commands",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("target_id", sa.String(length=36), nullable=False),
        sa.Column("card_id", sa.String(length=36), nullable=True),
        sa.Column("action", sa.String(length=32), nullable=False),
        sa.Column("remote_id", sa.String(length=255), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("error_message", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["card_id"], ["cards.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["target_id"], ["sync_targets.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_sync_commands_card_id", "sync_commands", ["card_id"], unique=False)
    op.create_index("ix_sync_commands_status", "sync_commands", ["status"], unique=False)
    op.create_index("ix_sync_commands_target_id", "sync_commands", ["target_id"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_sync_commands_target_id", table_name="sync_commands")
    op.drop_index("ix_sync_commands_status", table_name="sync_commands")
    op.drop_index("ix_sync_commands_card_id", table_name="sync_commands")
    op.drop_table("sync_commands")
