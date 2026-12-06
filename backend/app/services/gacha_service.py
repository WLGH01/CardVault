from __future__ import annotations

import random

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.db.models import Card, CardTag, SyncMapping, Tag
from app.schemas import GachaDrawRequest, GachaDrawResponse
from app.services.card_service import card_to_summary


def draw_gacha_cards(db: Session, payload: GachaDrawRequest) -> GachaDrawResponse:
    stmt = (
        select(Card)
        .options(
            selectinload(Card.card_tags).selectinload(CardTag.tag),
            selectinload(Card.sync_mappings).selectinload(SyncMapping.target),
            selectinload(Card.versions),
        )
        .where(Card.is_deleted.is_(False))
    )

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

    candidates = list(db.execute(stmt).scalars().all())
    pool_total = len(candidates)
    if pool_total == 0:
        return GachaDrawResponse(pool_total=0, drawn=[])

    target_count = min(payload.count, pool_total)
    exclude_set = set(payload.exclude_ids)
    fresh = [c for c in candidates if c.id not in exclude_set]
    sampling_pool = fresh if len(fresh) >= target_count else candidates
    picked = random.sample(sampling_pool, target_count)

    return GachaDrawResponse(
        pool_total=pool_total,
        drawn=[card_to_summary(c) for c in picked],
    )
