"""Cover sync and cross-platform matching without reading card JSON pages."""
from alembic import op

revision = "0006_sync_summary"
down_revision = "0005_remote_inventory"


def upgrade():
    op.create_index("ix_cards_sync_summary", "cards",
                    ["is_deleted", "id", "platform_support", "avatar_path", "name"])


def downgrade():
    op.drop_index("ix_cards_sync_summary", table_name="cards")
