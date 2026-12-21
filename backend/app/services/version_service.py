from __future__ import annotations

import copy
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.db.models import Card, CardTag, CardVersion, Tag
from app.schemas import CardVersionDetail, CardVersionItem, RestoreVersionResponse
from app.services.card_hash import compute_body_hash, compute_content_hash
from app.services.card_service import (
    _extract_card_counts,
    _get_or_create_tag,
    _load_card_with_relations,
    card_to_detail,
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _version_to_item(ver: CardVersion) -> CardVersionItem:
    snapshot = ver.snapshot_data or {}
    inner = snapshot.get("data") if isinstance(snapshot.get("data"), dict) else snapshot
    name = str(inner.get("name") or snapshot.get("name") or "Untitled").strip() or "Untitled"
    lore_count, regex_count, _ = _extract_card_counts(snapshot)
    has_avatar = bool(ver.avatar_path)
    return CardVersionItem(
        id=ver.id,
        card_id=ver.card_id,
        version_number=ver.version_number,
        note=ver.note,
        avatar_url=f"/api/cards/{ver.card_id}/versions/{ver.id}/avatar" if has_avatar else None,
        created_at=ver.created_at,
        name=name,
        lorebook_count=lore_count,
        regex_count=regex_count,
    )


def list_versions(db: Session, card_id: str) -> list[CardVersionItem] | None:
    if db.scalar(select(Card.id).where(Card.id == card_id)) is None:
        return None
    versions = (
        db.execute(
            select(CardVersion)
            .where(CardVersion.card_id == card_id)
            .order_by(CardVersion.version_number.desc(), CardVersion.created_at.desc())
            .execution_options(yield_per=8)
        )
        .scalars()
    )
    return [_version_to_item(v) for v in versions]


def get_version_detail(db: Session, card_id: str, version_id: str) -> CardVersionDetail | None:
    ver = db.execute(
        select(CardVersion).where(CardVersion.card_id == card_id, CardVersion.id == version_id)
    ).scalar_one_or_none()
    if ver is None:
        return None
    item = _version_to_item(ver)
    return CardVersionDetail(**item.model_dump(), snapshot_data=ver.snapshot_data or {})


def create_version_snapshot(db: Session, card: Card, note: str = "") -> CardVersion:
    max_num = db.execute(
        select(func.coalesce(func.max(CardVersion.version_number), 0)).where(
            CardVersion.card_id == card.id
        )
    ).scalar_one()
    ver = CardVersion(
        id=str(uuid.uuid4()),
        card_id=card.id,
        version_number=int(max_num) + 1,
        note=note.strip()[:500] or f"Snapshot v{int(max_num) + 1}",
        snapshot_data=copy.deepcopy(card.card_data or {}),
        avatar_path=card.avatar_path,
        created_at=_utcnow(),
    )
    db.add(ver)
    db.flush()
    return ver


def create_manual_version(db: Session, card_id: str, note: str = "") -> CardVersionItem | None:
    card = db.get(Card, card_id)
    if card is None:
        return None
    ver = create_version_snapshot(db, card, note=note)
    db.commit()
    db.refresh(ver)
    return _version_to_item(ver)


def _extract_snapshot_tags(snapshot: dict[str, Any]) -> list[str]:
    candidates: list[Any] = []
    inner = snapshot.get("data")
    if isinstance(inner, dict):
        if isinstance(inner.get("tags"), list):
            candidates.extend(inner["tags"])
        exts = inner.get("extensions")
        if isinstance(exts, dict) and isinstance(exts.get("tags"), list):
            candidates.extend(exts["tags"])
    if isinstance(snapshot.get("tags"), list):
        candidates.extend(snapshot["tags"])

    seen: set[str] = set()
    out: list[str] = []
    for item in candidates:
        if isinstance(item, str):
            c = item.strip()
            if c and c.lower() not in seen:
                seen.add(c.lower())
                out.append(c[:120])
    return out


def restore_version(
    db: Session,
    settings: Settings,
    card_id: str,
    version_id: str,
) -> RestoreVersionResponse | None:
    card = _load_card_with_relations(db, card_id)
    if card is None:
        return None
    target = db.execute(
        select(CardVersion).where(CardVersion.card_id == card_id, CardVersion.id == version_id)
    ).scalar_one_or_none()
    if target is None:
        return None

    # Auto-backup current state before restoring (PRD 4.2 & 6.4)
    auto_backup = create_version_snapshot(
        db,
        card,
        note=f"回退至 v{target.version_number} 前自动备份",
    )

    restored_data = copy.deepcopy(target.snapshot_data or {})
    inner = restored_data.get("data") if isinstance(restored_data.get("data"), dict) else restored_data
    card.card_data = restored_data
    card.counts = list(_extract_card_counts(restored_data))
    card.body_hash = compute_body_hash(restored_data)
    card.content_hash = compute_content_hash(restored_data)
    card.name = str(inner.get("name") or restored_data.get("name") or card.name).strip()[:255] or card.name
    card.description = str(inner.get("description") or restored_data.get("description") or "")
    card.creator = str(inner.get("creator") or restored_data.get("creator") or "").strip()[:255]

    if target.avatar_path and (settings.data_dir / target.avatar_path).exists():
        card.avatar_path = target.avatar_path

    # Re-sync tags from snapshot
    existing_sources = {
        ct.tag.name.lower(): ct.source for ct in card.card_tags if ct.tag is not None
    }
    card.card_tags.clear()
    db.flush()
    seen_ids: set[int] = set()
    for tag_name in _extract_snapshot_tags(restored_data):
        tag = _get_or_create_tag(db, tag_name)
        if tag.id not in seen_ids:
            seen_ids.add(tag.id)
            db.add(
                CardTag(
                    card_id=card.id,
                    tag_id=tag.id,
                    source=existing_sources.get(tag.name.lower(), "manual"),
                )
            )

    card.updated_at = _utcnow()
    db.commit()
    db.refresh(auto_backup)

    loaded = _load_card_with_relations(db, card_id)
    assert loaded is not None
    return RestoreVersionResponse(
        card=card_to_detail(loaded),
        auto_backup_version=_version_to_item(auto_backup),
        restored_from_version=target.version_number,
    )


def delete_version(
    db: Session,
    settings: Settings,
    card_id: str,
    version_id: str,
) -> bool:
    ver = db.execute(
        select(CardVersion).where(CardVersion.card_id == card_id, CardVersion.id == version_id)
    ).scalar_one_or_none()
    if ver is None:
        return False

    avatar_rel = ver.avatar_path
    db.delete(ver)
    db.flush()

    if avatar_rel:
        used_by_card = db.execute(
            select(Card.id).where(Card.avatar_path == avatar_rel)
        ).first()
        used_by_ver = db.execute(
            select(CardVersion.id).where(CardVersion.avatar_path == avatar_rel)
        ).first()
        if used_by_card is None and used_by_ver is None:
            full_path = settings.data_dir / avatar_rel
            if full_path.exists() and full_path.is_file():
                full_path.unlink(missing_ok=True)

    db.commit()
    return True


def get_version_avatar_path(
    db: Session,
    settings: Settings,
    card_id: str,
    version_id: str,
) -> Path | None:
    ver = db.execute(
        select(CardVersion).where(CardVersion.card_id == card_id, CardVersion.id == version_id)
    ).scalar_one_or_none()
    if ver is None or not ver.avatar_path:
        return None
    full_path = settings.data_dir / ver.avatar_path
    if not full_path.exists():
        return None
    return full_path
