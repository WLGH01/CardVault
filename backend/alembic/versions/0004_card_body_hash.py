"""Index normalized card bodies for incremental sync."""
from alembic import op
import sqlalchemy as sa

from app.services.card_service import _extract_card_counts
from app.services.card_hash import compute_body_hash, compute_content_hash

revision = "0004_card_body_hash"
down_revision = "0003_add_card_hashes"


def upgrade():
    op.add_column("cards", sa.Column("body_hash", sa.String(64)))
    op.add_column("cards", sa.Column("counts", sa.JSON))
    cards = sa.table("cards", sa.column("id"), sa.column("card_data", sa.JSON),
                     sa.column("counts", sa.JSON), sa.column("content_hash"), sa.column("body_hash"))
    conn = op.get_bind()
    rows = conn.execute(sa.select(cards.c.id, cards.c.card_data))
    for batch in rows.partitions(100):
        conn.execute(
            cards.update().where(cards.c.id == sa.bindparam("pk")).values(
                counts=sa.bindparam("stats", type_=sa.JSON),
                content_hash=sa.bindparam("content"), body_hash=sa.bindparam("body")
            ),
            [dict(pk=key, stats=_extract_card_counts(data), content=compute_content_hash(data), body=compute_body_hash(data))
             for key, data in batch],
        )
    op.create_index("ix_cards_body_hash", "cards", ["body_hash"])


def downgrade():
    op.drop_index("ix_cards_body_hash", table_name="cards")
    op.drop_column("cards", "counts")
    op.drop_column("cards", "body_hash")
