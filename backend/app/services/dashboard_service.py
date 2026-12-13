from __future__ import annotations

import time
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.orm import Session, defer, selectinload

from app.core.config import Settings
from app.db.models import Card, CardTag, Preset, SyncMapping, SyncTarget, Tag
from app.schemas import DashboardStats, RatingBucket, SyncTargetStatus, TopTagStat
from app.services.card_service import _fetch_card_counts, _fetch_version_counts, card_to_summary
from app.services.sync_service import _compute_target_status

_DIR_SIZE_CACHE: dict[str, tuple[float, int]] = {}
_DIR_SIZE_TTL_SEC = 30.0


def _compute_dir_size(root: Path) -> int:
    if not root.exists():
        return 0
    key = str(root)
    now = time.monotonic()
    cached = _DIR_SIZE_CACHE.get(key)
    if cached is not None and (now - cached[0]) < _DIR_SIZE_TTL_SEC:
        return cached[1]
    total = 0
    for item in root.rglob("*"):
        if item.is_file():
            try:
                total += item.stat().st_size
            except OSError:
                continue
    _DIR_SIZE_CACHE[key] = (now, total)
    return total


def get_dashboard_stats(db: Session, settings: Settings) -> DashboardStats:
    platform_rows = db.execute(
        select(Card.platform_support, func.count(Card.id))
        .where(Card.is_deleted.is_(False))
        .group_by(Card.platform_support)
    ).all()

    total_cards = 0
    platform_counts = {"sillytavern": 0, "rphub": 0, "both": 0}
    for plat, cnt in platform_rows:
        key = plat if plat in platform_counts else "both"
        platform_counts[key] += int(cnt)
        total_cards += int(cnt)

    trash_count = db.execute(
        select(func.count(Card.id)).where(Card.is_deleted.is_(True))
    ).scalar_one()

    total_presets = db.execute(select(func.count(Preset.id))).scalar_one()

    # Sync target status & deployed counts
    targets = db.execute(select(SyncTarget)).scalars().all()
    target_by_type = {t.type: t for t in targets}

    deployed_st = db.execute(
        select(func.count(func.distinct(SyncMapping.card_id)))
        .join(SyncTarget, SyncTarget.id == SyncMapping.target_id)
        .join(Card, Card.id == SyncMapping.card_id)
        .where(SyncTarget.type == "sillytavern", Card.is_deleted.is_(False))
    ).scalar_one()

    deployed_rphub = db.execute(
        select(func.count(func.distinct(SyncMapping.card_id)))
        .join(SyncTarget, SyncTarget.id == SyncMapping.target_id)
        .join(Card, Card.id == SyncMapping.card_id)
        .where(SyncTarget.type == "rphub", Card.is_deleted.is_(False))
    ).scalar_one()

    sync_statuses: list[SyncTargetStatus] = []
    for t_type, default_name, dep_count in (
        ("sillytavern", "SillyTavern 插件", deployed_st),
        ("rphub", "RP-Hub 服务端", deployed_rphub),
    ):
        target = target_by_type.get(t_type)
        if target is None:
            sync_statuses.append(
                SyncTargetStatus(
                    type=t_type,
                    name=default_name,
                    status="unconfigured",
                    last_sync_at=None,
                    deployed_count=dep_count,
                )
            )
        else:
            sync_statuses.append(
                SyncTargetStatus(
                    type=t_type,
                    name=target.name,
                    status=_compute_target_status(target),
                    last_sync_at=target.last_sync_at,
                    deployed_count=dep_count,
                )
            )

    # Rating distribution buckets
    buckets = {
        "未评分": 0,
        "0.5-1★": 0,
        "1.5-2★": 0,
        "2.5-3★": 0,
        "3.5-4★": 0,
        "4.5-5★": 0,
    }
    rating_values = db.execute(
        select(Card.rating).where(Card.is_deleted.is_(False))
    ).scalars().all()
    for rating_val in rating_values:
        r = rating_val or 0.0
        if r <= 0:
            buckets["未评分"] += 1
        elif r <= 1.0:
            buckets["0.5-1★"] += 1
        elif r <= 2.0:
            buckets["1.5-2★"] += 1
        elif r <= 3.0:
            buckets["2.5-3★"] += 1
        elif r <= 4.0:
            buckets["3.5-4★"] += 1
        else:
            buckets["4.5-5★"] += 1

    rating_distribution = [RatingBucket(bucket=k, count=v) for k, v in buckets.items()]

    # Top 10 tags on non-deleted cards
    top_tag_rows = db.execute(
        select(Tag.name, Tag.color, func.count(CardTag.card_id).label("cnt"))
        .join(CardTag, CardTag.tag_id == Tag.id)
        .join(Card, Card.id == CardTag.card_id)
        .where(Card.is_deleted.is_(False))
        .group_by(Tag.id)
        .order_by(func.count(CardTag.card_id).desc(), Tag.name.asc())
        .limit(10)
    ).all()
    top_tags = [
        TopTagStat(name=row.name, color=row.color, count=row.cnt)
        for row in top_tag_rows
    ]

    recent_models = (
        db.execute(
            select(Card)
            .options(
                defer(Card.card_data),
                selectinload(Card.card_tags).selectinload(CardTag.tag),
                selectinload(Card.sync_mappings).selectinload(SyncMapping.target),
            )
            .where(Card.is_deleted.is_(False))
            .order_by(Card.updated_at.desc(), Card.created_at.desc())
            .limit(8)
        )
        .scalars()
        .all()
    )
    recent_ids = [c.id for c in recent_models]
    version_counts = _fetch_version_counts(db, recent_ids)
    card_counts_map = _fetch_card_counts(db, recent_ids)
    recent_cards = [
        card_to_summary(
            card,
            version_count=version_counts.get(card.id, 1),
            card_counts=card_counts_map.get(card.id),
        )
        for card in recent_models
    ]

    return DashboardStats(
        total_cards=total_cards,
        platform_counts=platform_counts,
        deployed_sillytavern=deployed_st,
        deployed_rphub=deployed_rphub,
        total_presets=total_presets,
        trash_count=trash_count,
        storage_bytes=_compute_dir_size(settings.data_dir),
        sync_targets=sync_statuses,
        rating_distribution=rating_distribution,
        top_tags=top_tags,
        recent_cards=recent_cards,
    )
