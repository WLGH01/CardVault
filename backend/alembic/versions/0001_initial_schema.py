"""initial schema

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-06 00:00:00.000000
"""
from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0001_initial_schema"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "cards",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("creator", sa.String(length=255), nullable=False),
        sa.Column("avatar_path", sa.String(length=512), nullable=True),
        sa.Column("source_format", sa.String(length=32), nullable=False),
        sa.Column("card_data", sa.JSON(), nullable=False),
        sa.Column("platform_support", sa.String(length=32), nullable=False),
        sa.Column("rating", sa.Float(), nullable=False),
        sa.Column("file_size", sa.Integer(), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_cards_is_deleted", "cards", ["is_deleted"], unique=False)
    op.create_index("ix_cards_name", "cards", ["name"], unique=False)
    op.create_index("ix_cards_platform_support", "cards", ["platform_support"], unique=False)
    op.create_index("ix_cards_rating", "cards", ["rating"], unique=False)
    op.create_index("ix_cards_updated_at", "cards", ["updated_at"], unique=False)

    op.create_table(
        "card_versions",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("card_id", sa.String(length=36), nullable=False),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("note", sa.String(length=500), nullable=False),
        sa.Column("snapshot_data", sa.JSON(), nullable=False),
        sa.Column("avatar_path", sa.String(length=512), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["card_id"], ["cards.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_card_versions_card_id", "card_versions", ["card_id"], unique=False)

    op.create_table(
        "tags",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("color", sa.String(length=32), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_tags_name", "tags", ["name"], unique=True)

    op.create_table(
        "card_tags",
        sa.Column("card_id", sa.String(length=36), nullable=False),
        sa.Column("tag_id", sa.Integer(), nullable=False),
        sa.Column("source", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["card_id"], ["cards.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["tag_id"], ["tags.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("card_id", "tag_id"),
    )

    op.create_table(
        "presets",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("platform", sa.String(length=32), nullable=False),
        sa.Column("category", sa.String(length=64), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("content", sa.JSON(), nullable=False),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("file_size", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_presets_category", "presets", ["category"], unique=False)
    op.create_index("ix_presets_name", "presets", ["name"], unique=False)
    op.create_index("ix_presets_platform", "presets", ["platform"], unique=False)

    op.create_table(
        "sync_targets",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("type", sa.String(length=32), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("endpoint_url", sa.String(length=512), nullable=False),
        sa.Column("api_key", sa.String(length=255), nullable=False),
        sa.Column("last_sync_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_sync_targets_type", "sync_targets", ["type"], unique=False)

    op.create_table(
        "sync_mappings",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("card_id", sa.String(length=36), nullable=False),
        sa.Column("target_id", sa.String(length=36), nullable=False),
        sa.Column("remote_id", sa.String(length=255), nullable=False),
        sa.Column("synced_version_id", sa.String(length=36), nullable=True),
        sa.Column("synced_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["card_id"], ["cards.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["target_id"], ["sync_targets.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_sync_mappings_card_id", "sync_mappings", ["card_id"], unique=False)
    op.create_index("ix_sync_mappings_target_id", "sync_mappings", ["target_id"], unique=False)

    op.create_table(
        "ai_configs",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("provider", sa.String(length=32), nullable=False),
        sa.Column("base_url", sa.String(length=512), nullable=False),
        sa.Column("api_key", sa.String(length=512), nullable=False),
        sa.Column("model", sa.String(length=255), nullable=False),
        sa.Column("global_prompts", sa.JSON(), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )


def downgrade() -> None:
    op.drop_table("ai_configs")
    op.drop_index("ix_sync_mappings_target_id", table_name="sync_mappings")
    op.drop_index("ix_sync_mappings_card_id", table_name="sync_mappings")
    op.drop_table("sync_mappings")
    op.drop_index("ix_sync_targets_type", table_name="sync_targets")
    op.drop_table("sync_targets")
    op.drop_index("ix_presets_platform", table_name="presets")
    op.drop_index("ix_presets_name", table_name="presets")
    op.drop_index("ix_presets_category", table_name="presets")
    op.drop_table("presets")
    op.drop_table("card_tags")
    op.drop_index("ix_tags_name", table_name="tags")
    op.drop_table("tags")
    op.drop_index("ix_card_versions_card_id", table_name="card_versions")
    op.drop_table("card_versions")
    op.drop_index("ix_cards_updated_at", table_name="cards")
    op.drop_index("ix_cards_rating", table_name="cards")
    op.drop_index("ix_cards_platform_support", table_name="cards")
    op.drop_index("ix_cards_name", table_name="cards")
    op.drop_index("ix_cards_is_deleted", table_name="cards")
    op.drop_table("cards")
