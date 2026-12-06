"""add card file_md5 and content_hash

Revision ID: 0003_add_card_hashes
Revises: 0002_add_sync_commands
Create Date: 2026-12-07 03:20:00.000000
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0003_add_card_hashes"
down_revision: Union[str, Sequence[str], None] = "0002_add_sync_commands"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "cards",
        sa.Column("file_md5", sa.String(length=32), nullable=False, server_default=""),
    )
    op.add_column(
        "cards",
        sa.Column("content_hash", sa.String(length=64), nullable=False, server_default=""),
    )
    op.create_index("ix_cards_file_md5", "cards", ["file_md5"], unique=False)
    op.create_index("ix_cards_content_hash", "cards", ["content_hash"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_cards_content_hash", table_name="cards")
    op.drop_index("ix_cards_file_md5", table_name="cards")
    op.drop_column("cards", "content_hash")
    op.drop_column("cards", "file_md5")
