"""Track confirmed inventory separately from heartbeat timestamps."""
from alembic import op
import sqlalchemy as sa

revision = "0005_remote_inventory"
down_revision = "0004_card_body_hash"


def upgrade():
    op.add_column("sync_targets", sa.Column("inventory_at", sa.DateTime(timezone=True)))
    op.add_column("sync_mappings", sa.Column("remote_name", sa.String(255)))


def downgrade():
    op.drop_column("sync_mappings", "remote_name")
    op.drop_column("sync_targets", "inventory_at")
