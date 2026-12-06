from __future__ import annotations

import random

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.db.models import Card, CardTag, SyncMapping, Tag
from app.schemas import GachaDrawRequest, GachaDrawResponse
from app.services.card_service import _fetch_version_counts, card_to_summary


def draw_gacha_cards(db: Session, payload: GachaDrawRequest) -> GachaDrawResponse:
    stmt = select(Card.id).where(Card.is_deleted.is_(False))

    if payload.pool == "sillytavern":
        if payload.strict_platform_only:
            stmt = stmt.where(Card.platform_support == "sillytavern")
        else:
            stmt = stmt.where(Card.platform_support.in_(["sillytavern", "both"]))
    elif payload.pool == "rphub":
        if payload.strict_platform_only:
            stmt = stmt.where(Card.platform_support == "rphub")
        else:
            stmt = stmt.where(Card.platform_support.in_(["rphub", "both"]))

    cleaned_tags = [t.strip() for t in payload.tags if t.strip()]
    if cleaned_tags:
        lowered_tags = [t.lower() for t in cleaned_tags]
        if payload.tag_mode == "or":
            or_subq = (
                select(CardTag.card_id)
                .join(Tag, Tag.id == CardTag.tag_id)
                .where(func.lower(Tag.name).in_(lowered_tags))
            )
            stmt = stmt.where(Card.id.in_(or_subq))
        else:
            for tag_val in lowered_tags:
                and_subq = (
                    select(CardTag.card_id)
                    .join(Tag, Tag.id == CardTag.tag_id)
                    .where(func.lower(Tag.name) == tag_val)
                )
                stmt = stmt.where(Card.id.in_(and_subq))

    if payload.min_rating is not None and payload.min_rating > 0:
        stmt = stmt.where(Card.rating >= payload.min_rating)

    candidate_ids = [str(cid) for cid in db.execute(stmt).scalars().all()]
    pool_total = len(candidate_ids)
    if pool_total == 0:
        return GachaDrawResponse(pool_total=0, drawn=[])

    target_count = min(payload.count, pool_total)
    exclude_set = set(payload.exclude_ids)
    fresh = [cid for cid in candidate_ids if cid not in exclude_set]
    sampling_pool = fresh if len(fresh) >= target_count else candidate_ids
    picked_ids = random.sample(sampling_pool, target_count)

    picked_cards = (
        db.execute(
            select(Card)
            .options(
                selectinload(Card.card_tags).selectinload(CardTag.tag),
                selectinload(Card.sync_mappings).selectinload(SyncMapping.target),
            )
            .where(Card.id.in_(picked_ids))
        )
        .scalars()
        .all()
    )
    by_id = {c.id: c for c in picked_cards}
    version_counts = _fetch_version_counts(db, picked_ids)
    ordered_picked = [by_id[cid] for cid in picked_ids if cid in by_id]

    return GachaDrawResponse(
        pool_total=pool_total,
        drawn=[
            card_to_summary(c, version_count=version_counts.get(c.id, 1))
            for c in ordered_picked
        ],
    )
