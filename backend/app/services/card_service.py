from __future__ import annotations

import copy
import json
import threading
import uuid
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import Session, defer, selectinload

from app.core.config import Settings
from app.db.models import Card, CardTag, CardVersion, SyncMapping, SyncTarget, Tag
from app.schemas import (
    CardContentUpdate,
    CardDetail,
    CardListResponse,
    CardSummary,
    CardUpdate,
    ImportFileResult,
    TagItem,
)
from app.services.card_hash import compute_body_hash, compute_content_hash, compute_file_md5, matches_cross_platform
from app.services.png_card import (
    CardParseError,
    build_placeholder_png,
    embed_card_in_png,
    parse_card_file,
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _extract_card_counts(card_data: dict[str, Any]) -> tuple[int, int, int]:
    data_obj = card_data.get("data") if isinstance(card_data.get("data"), dict) else card_data
    lore_entries: list[Any] | dict[Any, Any] = []
    char_book = data_obj.get("character_book")
    if isinstance(char_book, dict):
        raw_entries = char_book.get("entries")
        if isinstance(raw_entries, (list, dict)):
            lore_entries = raw_entries

    alt_greetings = data_obj.get("alternate_greetings")
    alt_count = len(alt_greetings) if isinstance(alt_greetings, list) else 0

    regex_count = 0
    extensions = data_obj.get("extensions")
    if isinstance(extensions, dict) and isinstance(extensions.get("regex_scripts"), list):
        regex_count = len(extensions["regex_scripts"])

    return len(lore_entries), regex_count, alt_count


_THUMB_WIDTH_BUCKETS = (240, 480, 720)
_THUMB_LOCKS_GUARD = threading.Lock()
_THUMB_LOCKS: dict[str, threading.Lock] = {}


def _get_thumb_lock(key: str) -> threading.Lock:
    with _THUMB_LOCKS_GUARD:
        lock = _THUMB_LOCKS.get(key)
        if lock is None:
            if len(_THUMB_LOCKS) > 4096:
                _THUMB_LOCKS.clear()
            lock = threading.Lock()
            _THUMB_LOCKS[key] = lock
        return lock


def _normalize_thumb_width(width: int) -> int:
    for bucket in _THUMB_WIDTH_BUCKETS:
        if width <= bucket:
            return bucket
    return _THUMB_WIDTH_BUCKETS[-1]


def _cleanup_thumbs_for_rel_path(settings: Settings, rel_path: str | None) -> None:
    if not rel_path or not settings.thumbs_dir.exists():
        return
    stem = Path(rel_path).stem
    for thumb_file in settings.thumbs_dir.glob(f"{stem}_w*.*"):
        if thumb_file.is_file():
            thumb_file.unlink(missing_ok=True)


def _fetch_version_counts(db: Session, card_ids: list[str]) -> dict[str, int]:
    if not card_ids:
        return {}
    out: dict[str, int] = {}
    unique_ids = list(dict.fromkeys(card_ids))
    for i in range(0, len(unique_ids), 400):
        chunk = unique_ids[i : i + 400]
        rows = db.execute(
            select(CardVersion.card_id, func.count(CardVersion.id))
            .where(CardVersion.card_id.in_(chunk))
            .group_by(CardVersion.card_id)
        ).all()
        for cid, cnt in rows:
            out[str(cid)] = int(cnt)
    return out


def card_to_summary(
    card: Card,
    version_count: int | None = None,
) -> CardSummary:
    tags = [
        TagItem(
            id=ct.tag.id,
            name=ct.tag.name,
            color=ct.tag.color,
            source=ct.source,
        )
        for ct in sorted(card.card_tags, key=lambda x: x.tag.name.lower())
        if ct.tag is not None
    ]
    deployed_targets = sorted(
        {m.target.type for m in card.sync_mappings if m.target is not None}
    )
    lore_count, regex_count, alt_count = card.counts or _extract_card_counts(card.card_data or {})
    has_avatar = bool(card.avatar_path)
    ver_token = Path(card.avatar_path).stem if card.avatar_path else ""
    resolved_vc = (
        version_count
        if version_count is not None
        else (len(card.versions) if "versions" in card.__dict__ else 1)
    )
    return CardSummary(
        id=card.id,
        name=card.name,
        description=card.description,
        creator=card.creator,
        has_avatar=has_avatar,
        avatar_url=f"/api/cards/{card.id}/avatar?v={ver_token}" if has_avatar else None,
        thumb_url=(
            f"/api/cards/{card.id}/avatar?thumb=1&w=480&v={ver_token}" if has_avatar else None
        ),
        source_format=card.source_format,
        platform_support=card.platform_support,
        rating=card.rating,
        file_size=card.file_size,
        is_deleted=card.is_deleted,
        deleted_at=card.deleted_at,
        created_at=card.created_at,
        updated_at=card.updated_at,
        tags=tags,
        deployed_targets=deployed_targets,
        version_count=resolved_vc,
        lorebook_count=lore_count,
        regex_count=regex_count,
        alt_greetings_count=alt_count,
    )


def card_to_detail(card: Card) -> CardDetail:
    summary = card_to_summary(card)
    return CardDetail(**summary.model_dump(), card_data=card.card_data or {})


def _get_or_create_tag(db: Session, tag_name: str) -> Tag:
    cleaned = tag_name.strip()[:120]
    existing = (
        db.execute(select(Tag).where(func.lower(Tag.name) == cleaned.lower()))
        .scalars()
        .first()
    )
    if existing is not None:
        return existing
    tag = Tag(name=cleaned)
    db.add(tag)
    db.flush()
    return tag


def _load_card_with_relations(db: Session, card_id: str) -> Card | None:
    stmt = (
        select(Card)
        .options(
            selectinload(Card.card_tags).selectinload(CardTag.tag),
            selectinload(Card.sync_mappings).selectinload(SyncMapping.target),
            selectinload(Card.versions),
        )
        .where(Card.id == card_id)
    )
    return db.execute(stmt).scalar_one_or_none()


def find_duplicate(db: Session, *, file_md5=None, content_hash=None, body_hash=None) -> Card | None:
    for column, value in ((Card.file_md5, file_md5), (Card.content_hash, content_hash),
                          (Card.body_hash, body_hash)):
        if value:
            hit = db.scalar(select(Card).where(Card.is_deleted.is_(False), column == value)
                            .order_by(Card.avatar_path.is_(None), Card.created_at).limit(1))
            if hit is not None:
                return hit
    return None


def find_cross_platform_card(db: Session, platform: str, name: str, data: dict[str, Any]) -> Card | None:
    opposite = {"sillytavern": "rphub", "rphub": "sillytavern"}.get(platform)
    if not opposite or not name:
        return None
    candidates = db.scalars(select(Card).where(
        Card.is_deleted.is_(False), Card.name == name, Card.platform_support.in_([opposite, "both"])
    ))
    matches = [c for c in candidates if matches_cross_platform(c.card_data, data)]
    return matches[0] if len(matches) == 1 else None


def import_card_file(
    db: Session,
    settings: Settings,
    filename: str,
    raw_bytes: bytes,
    *,
    sync_import: bool = False,
    platform_support: str = "both",
    extra_tags: list[str] | None = None,
) -> ImportFileResult:
    try:
        parsed = parse_card_file(filename, raw_bytes)
    except CardParseError as exc:
        return ImportFileResult(filename=filename, success=False, error=str(exc))

    file_md5 = compute_file_md5(raw_bytes)
    content_hash = compute_content_hash(parsed.card_data)
    body_hash = compute_body_hash(parsed.card_data)
    # Serialize the check and insert across SQLite connections, including plugin uploads.
    if not db.connection().connection.driver_connection.in_transaction:
        db.execute(text("BEGIN IMMEDIATE"))
    existing = find_duplicate(db, file_md5=file_md5, content_hash=content_hash,
                              body_hash=body_hash if sync_import else None)
    if existing is None and sync_import:
        existing = find_cross_platform_card(db, platform_support, parsed.name, parsed.card_data)
    if existing is not None:
        if sync_import and existing.platform_support != platform_support:
            existing.platform_support = "both"
        result = ImportFileResult(filename=filename, success=True, duplicate=True,
                                  card=card_to_summary(existing))
        db.commit()
        return result

    card_id = str(uuid.uuid4())
    avatar_rel: str | None = None
    if parsed.is_png:
        settings.avatars_dir.mkdir(parents=True, exist_ok=True)
        avatar_rel = f"avatars/{card_id}.png"
        (settings.data_dir / avatar_rel).write_bytes(raw_bytes)

    now = _utcnow()
    card = Card(
        id=card_id,
        name=parsed.name,
        description=parsed.description,
        creator=parsed.creator,
        avatar_path=avatar_rel,
        source_format=parsed.source_format,
        card_data=parsed.card_data,
        platform_support=platform_support if platform_support in {"sillytavern", "rphub", "both"} else "both",
        rating=0.0,
        file_size=len(raw_bytes),
        file_md5=file_md5,
        counts=list(_extract_card_counts(parsed.card_data)),
        body_hash=body_hash,
        content_hash=content_hash,
        is_deleted=False,
        created_at=now,
        updated_at=now,
    )
    db.add(card)
    db.flush()

    seen_tag_ids: set[int] = set()
    for tag_name in parsed.tags:
        tag = _get_or_create_tag(db, tag_name)
        if tag.id not in seen_tag_ids:
            seen_tag_ids.add(tag.id)
            db.add(CardTag(card_id=card.id, tag_id=tag.id, source="st_import"))

    for tag_name in extra_tags or []:
        cleaned = tag_name.strip()
        if not cleaned:
            continue
        tag = _get_or_create_tag(db, cleaned)
        if tag.id not in seen_tag_ids:
            seen_tag_ids.add(tag.id)
            db.add(CardTag(card_id=card.id, tag_id=tag.id, source="manual"))

    version = CardVersion(
        id=str(uuid.uuid4()),
        card_id=card.id,
        version_number=1,
        note="Initial import",
        snapshot_data=parsed.card_data,
        avatar_path=avatar_rel,
        created_at=now,
    )
    db.add(version)
    db.commit()

    loaded = _load_card_with_relations(db, card.id)
    assert loaded is not None
    return ImportFileResult(
        filename=filename,
        success=True,
        card=card_to_summary(loaded),
        extracted_tags=parsed.tags,
    )


def list_cards(
    db: Session,
    *,
    is_deleted: bool = False,
    platform_support: str = "all",
    deployed_to: str = "all",
    tags: list[str] | None = None,
    tag_mode: str = "and",
    min_rating: float | None = None,
    max_rating: float | None = None,
    q: str = "",
    sort_by: str = "updated_at",
    sort_order: str = "desc",
    page: int = 1,
    page_size: int = 40,
) -> CardListResponse:
    filter_stmt = select(Card).where(Card.is_deleted.is_(is_deleted))

    if platform_support in {"sillytavern", "rphub", "both"}:
        filter_stmt = filter_stmt.where(Card.platform_support == platform_support)

    if deployed_to in {"sillytavern", "rphub"}:
        deployed_subq = (
            select(SyncMapping.card_id)
            .join(SyncTarget, SyncTarget.id == SyncMapping.target_id)
            .where(SyncTarget.type == deployed_to)
        )
        filter_stmt = filter_stmt.where(Card.id.in_(deployed_subq))
    elif deployed_to == "none":
        deployed_subq = select(SyncMapping.card_id)
        filter_stmt = filter_stmt.where(~Card.id.in_(deployed_subq))

    cleaned_tags = [t.strip() for t in (tags or []) if t.strip()]
    if cleaned_tags:
        lowered_tags = [t.lower() for t in cleaned_tags]
        if tag_mode == "or":
            or_subq = (
                select(CardTag.card_id)
                .join(Tag, Tag.id == CardTag.tag_id)
                .where(func.lower(Tag.name).in_(lowered_tags))
            )
            filter_stmt = filter_stmt.where(Card.id.in_(or_subq))
        else:
            for tag_val in lowered_tags:
                and_subq = (
                    select(CardTag.card_id)
                    .join(Tag, Tag.id == CardTag.tag_id)
                    .where(func.lower(Tag.name) == tag_val)
                )
                filter_stmt = filter_stmt.where(Card.id.in_(and_subq))

    if min_rating is not None:
        filter_stmt = filter_stmt.where(Card.rating >= min_rating)
    if max_rating is not None:
        filter_stmt = filter_stmt.where(Card.rating <= max_rating)

    query_text = q.strip()
    if query_text:
        like_pattern = f"%{query_text}%"
        tag_match_subq = (
            select(CardTag.card_id)
            .join(Tag, Tag.id == CardTag.tag_id)
            .where(Tag.name.ilike(like_pattern))
        )
        filter_stmt = filter_stmt.where(
            or_(
                Card.name.ilike(like_pattern),
                Card.description.ilike(like_pattern),
                Card.creator.ilike(like_pattern),
                Card.id.in_(tag_match_subq),
            )
        )

    total = int(db.execute(select(func.count()).select_from(filter_stmt.subquery())).scalar_one())

    sort_col_map = {
        "updated_at": Card.updated_at,
        "created_at": Card.created_at,
        "rating": Card.rating,
        "name": func.lower(Card.name),
    }
    sort_col = sort_col_map.get(sort_by, Card.updated_at)
    order_expr = sort_col.asc() if sort_order == "asc" else sort_col.desc()
    offset = max(page - 1, 0) * page_size

    paged_stmt = (
        filter_stmt.options(
            defer(Card.card_data),
            selectinload(Card.card_tags).selectinload(CardTag.tag),
            selectinload(Card.sync_mappings).selectinload(SyncMapping.target),
        )
        .order_by(order_expr, Card.created_at.desc())
        .offset(offset)
        .limit(page_size)
    )
    paged = db.execute(paged_stmt).scalars().all()
    paged_ids = [c.id for c in paged]
    version_counts = _fetch_version_counts(db, paged_ids)

    return CardListResponse(
        items=[
            card_to_summary(
                card,
                version_count=version_counts.get(card.id, 1),
            )
            for card in paged
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


def get_card_detail(db: Session, card_id: str) -> CardDetail | None:
    card = _load_card_with_relations(db, card_id)
    if card is None:
        return None
    return card_to_detail(card)


def update_card(db: Session, card_id: str, payload: CardUpdate) -> CardDetail | None:
    card = _load_card_with_relations(db, card_id)
    if card is None:
        return None

    if payload.name is not None:
        card.name = payload.name.strip()
        if isinstance(card.card_data, dict):
            updated_data = dict(card.card_data)
            if isinstance(updated_data.get("data"), dict):
                inner = dict(updated_data["data"])
                inner["name"] = card.name
                updated_data["data"] = inner
            if "name" in updated_data:
                updated_data["name"] = card.name
            card.card_data = updated_data

    if payload.platform_support is not None:
        card.platform_support = payload.platform_support

    if payload.rating is not None:
        clamped = round(max(0.0, min(5.0, float(payload.rating))) * 2.0) / 2.0
        card.rating = clamped

    if payload.tags is not None:
        existing_sources = {
            ct.tag.name.lower(): ct.source
            for ct in card.card_tags
            if ct.tag is not None
        }
        card.card_tags.clear()
        db.flush()

        seen_ids: set[int] = set()
        cleaned_names: list[str] = []
        for raw_name in payload.tags:
            cleaned = raw_name.strip()
            if not cleaned:
                continue
            tag = _get_or_create_tag(db, cleaned)
            if tag.id in seen_ids:
                continue
            seen_ids.add(tag.id)
            cleaned_names.append(tag.name)
            source = existing_sources.get(tag.name.lower(), "manual")
            db.add(CardTag(card_id=card.id, tag_id=tag.id, source=source))

        # Keep embedded card_data.data.tags synchronized
        if isinstance(card.card_data, dict):
            updated_data = dict(card.card_data)
            if isinstance(updated_data.get("data"), dict):
                inner = dict(updated_data["data"])
                inner["tags"] = cleaned_names
                updated_data["data"] = inner
            elif "tags" in updated_data:
                updated_data["tags"] = cleaned_names
            card.card_data = updated_data

    card.content_hash = compute_content_hash(card.card_data)
    card.updated_at = _utcnow()
    db.commit()
    loaded = _load_card_with_relations(db, card_id)
    assert loaded is not None
    return card_to_detail(loaded)


def apply_editor_payload_to_card_data(
    existing_data: dict[str, Any] | None,
    payload: CardContentUpdate,
    synced_tags: list[str] | None = None,
) -> dict[str, Any]:
    """Merge deep editor fields into existing V2/V3 card_data while preserving unknown extension keys."""
    base = copy.deepcopy(payload.card_data if payload.card_data is not None else (existing_data or {}))
    if not isinstance(base, dict):
        base = {}

    if "data" not in base or not isinstance(base.get("data"), dict):
        # Promote legacy V1 card structure into V2 envelope while keeping existing top-level keys
        inner: dict[str, Any] = {
            "name": base.get("name", ""),
            "description": base.get("description", ""),
            "personality": base.get("personality", ""),
            "scenario": base.get("scenario", ""),
            "first_mes": base.get("first_mes", ""),
            "mes_example": base.get("mes_example", ""),
            "creator": base.get("creator", ""),
            "character_version": base.get("character_version", ""),
            "creator_notes": base.get("creator_notes", ""),
            "system_prompt": base.get("system_prompt", ""),
            "post_history_instructions": base.get("post_history_instructions", ""),
            "alternate_greetings": base.get("alternate_greetings", []),
            "tags": base.get("tags", []),
            "extensions": copy.deepcopy(base.get("extensions")) if isinstance(base.get("extensions"), dict) else {},
        }
        base.setdefault("spec", "chara_card_v2")
        base.setdefault("spec_version", "2.0")
        base["data"] = inner
    else:
        inner = base["data"]

    scalar_fields = (
        "name",
        "description",
        "personality",
        "scenario",
        "first_mes",
        "mes_example",
        "creator",
        "character_version",
        "creator_notes",
        "system_prompt",
        "post_history_instructions",
    )
    for field in scalar_fields:
        val = getattr(payload, field)
        if val is not None:
            cleaned = val.strip() if field in ("name", "creator", "character_version") else val
            inner[field] = cleaned
            if field in ("name", "description", "personality", "scenario", "first_mes", "mes_example") and (
                field in base or base.get("spec") != "chara_card_v3"
            ):
                base[field] = cleaned

    if payload.alternate_greetings is not None:
        inner["alternate_greetings"] = list(payload.alternate_greetings)

    if payload.character_book is not None:
        book = copy.deepcopy(payload.character_book)
        raw_entries = book.get("entries")
        if isinstance(raw_entries, dict):
            book["entries"] = list(raw_entries.values())
        elif not isinstance(raw_entries, list):
            book["entries"] = []
        inner["character_book"] = book

    if payload.regex_scripts is not None:
        extensions = inner.get("extensions")
        if not isinstance(extensions, dict):
            extensions = {}
        extensions["regex_scripts"] = copy.deepcopy(payload.regex_scripts)
        inner["extensions"] = extensions

    if synced_tags is not None:
        inner["tags"] = list(synced_tags)
        if "tags" in base:
            base["tags"] = list(synced_tags)

    base["data"] = inner
    return base


def save_card_content(
    db: Session,
    card_id: str,
    payload: CardContentUpdate,
) -> CardDetail | None:
    from app.services.version_service import create_version_snapshot

    card = _load_card_with_relations(db, card_id)
    if card is None:
        return None

    synced_tags: list[str] | None = None
    if payload.tags is not None:
        existing_sources = {
            ct.tag.name.lower(): ct.source
            for ct in card.card_tags
            if ct.tag is not None
        }
        card.card_tags.clear()
        db.flush()
        seen_ids: set[int] = set()
        cleaned_names: list[str] = []
        for raw_name in payload.tags:
            cleaned = raw_name.strip()
            if not cleaned:
                continue
            tag = _get_or_create_tag(db, cleaned)
            if tag.id in seen_ids:
                continue
            seen_ids.add(tag.id)
            cleaned_names.append(tag.name)
            db.add(
                CardTag(
                    card_id=card.id,
                    tag_id=tag.id,
                    source=existing_sources.get(tag.name.lower(), "manual"),
                )
            )
        synced_tags = cleaned_names

    merged_data = apply_editor_payload_to_card_data(card.card_data, payload, synced_tags=synced_tags)
    inner = merged_data.get("data") if isinstance(merged_data.get("data"), dict) else merged_data

    card.card_data = merged_data
    card.counts = list(_extract_card_counts(merged_data))
    card.body_hash = compute_body_hash(merged_data)
    card.content_hash = compute_content_hash(merged_data)
    card.name = str(inner.get("name") or card.name).strip()[:255] or card.name
    card.description = str(inner.get("description") or "")
    card.creator = str(inner.get("creator") or "").strip()[:255]
    if payload.platform_support is not None:
        card.platform_support = payload.platform_support
    if payload.rating is not None:
        card.rating = round(max(0.0, min(5.0, float(payload.rating))) * 2.0) / 2.0
    card.updated_at = _utcnow()
    db.flush()

    if payload.create_version:
        create_version_snapshot(db, card, note=payload.version_note or "编辑器保存快照")

    db.commit()
    loaded = _load_card_with_relations(db, card_id)
    assert loaded is not None
    return card_to_detail(loaded)


def replace_card_avatar(
    db: Session,
    settings: Settings,
    card_id: str,
    raw_bytes: bytes,
) -> CardDetail | None:
    card = _load_card_with_relations(db, card_id)
    if card is None:
        return None

    try:
        with Image.open(BytesIO(raw_bytes)) as img:
            converted = img.convert("RGBA") if img.mode in ("RGBA", "LA", "P") else img.convert("RGB")
            out_buf = BytesIO()
            converted.save(out_buf, format="PNG")
            png_bytes = out_buf.getvalue()
    except Exception as exc:
        raise CardParseError(f"无法解析上传的头像图片: {exc}") from exc

    settings.avatars_dir.mkdir(parents=True, exist_ok=True)
    new_rel = f"avatars/{card.id}_{uuid.uuid4().hex[:8]}.png"
    (settings.data_dir / new_rel).write_bytes(png_bytes)

    old_rel = card.avatar_path
    card.avatar_path = new_rel
    card.file_size = len(png_bytes)
    card.updated_at = _utcnow()
    db.flush()

    # Clean up cached thumbnails for previous avatar; remove old original file only if unused by versions
    if old_rel and old_rel != new_rel:
        _cleanup_thumbs_for_rel_path(settings, old_rel)
        used_by_ver = db.execute(
            select(CardVersion.id).where(CardVersion.avatar_path == old_rel)
        ).first()
        used_by_other = db.execute(
            select(Card.id).where(Card.id != card.id, Card.avatar_path == old_rel)
        ).first()
        if used_by_ver is None and used_by_other is None:
            old_full = settings.data_dir / old_rel
            if old_full.exists() and old_full.is_file():
                old_full.unlink(missing_ok=True)

    db.commit()
    loaded = _load_card_with_relations(db, card_id)
    assert loaded is not None
    return card_to_detail(loaded)


def reconcile_platform_cards(db: Session) -> int:
    """Repair already mapped pairs during full sync without loading the whole vault."""
    db.flush()
    names = (select(Card.name).where(Card.is_deleted.is_(False))
             .group_by(Card.name).having(func.count() == 2,
                 func.min(Card.platform_support) == "rphub",
                 func.max(Card.platform_support) == "sillytavern"))
    pairs: dict[str, dict[str, Card]] = {}
    for card in db.scalars(select(Card).where(Card.is_deleted.is_(False), Card.name.in_(names))
                           .execution_options(populate_existing=True)):
        pairs.setdefault(card.name, {})[card.platform_support] = card
    merged = 0
    for pair in pairs.values():
        keep, other = pair["sillytavern"], pair["rphub"]
        mappings = keep.sync_mappings + other.sync_mappings
        if not mappings or any(m.remote_id.startswith("pending:") for m in mappings):
            continue
        if {m.target_id for m in keep.sync_mappings} & {m.target_id for m in other.sync_mappings}:
            continue
        if not matches_cross_platform(keep.card_data, other.card_data):
            continue
        if not keep.avatar_path and other.avatar_path:
            keep, other = other, keep
        _merge_platform_cards(db, keep, other)
        merged += 1
    return merged


def _merge_platform_cards(db: Session, keep: Card, other: Card) -> None:
    tag_ids = {link.tag_id for link in keep.card_tags}
    for link in other.card_tags:
        if link.tag_id not in tag_ids:
            db.add(CardTag(card_id=keep.id, tag_id=link.tag_id, source=link.source))
    for mapping in list(other.sync_mappings):
        mapping.card = keep
        mapping.synced_version_id = None
    keep.platform_support = "both"
    keep.rating = max(keep.rating, other.rating)
    other.is_deleted = True
    other.deleted_at = _utcnow()


def soft_delete_cards(db: Session, card_ids: list[str]) -> tuple[int, list[str]]:
    now = _utcnow()
    affected = 0
    skipped: list[str] = []
    for cid in card_ids:
        card = db.get(Card, cid)
        if card is None or card.is_deleted:
            skipped.append(cid)
            continue
        card.is_deleted = True
        card.deleted_at = now
        card.updated_at = now
        affected += 1
    db.commit()
    return affected, skipped


def restore_cards(db: Session, card_ids: list[str]) -> tuple[int, list[str]]:
    now = _utcnow()
    affected = 0
    skipped: list[str] = []
    for cid in card_ids:
        card = db.get(Card, cid)
        if card is None or not card.is_deleted:
            skipped.append(cid)
            continue
        card.is_deleted = False
        card.deleted_at = None
        card.updated_at = now
        affected += 1
    db.commit()
    return affected, skipped


def _delete_avatar_files_for_card(db: Session, settings: Settings, card: Card) -> None:
    candidate_paths: set[str] = set()
    if card.avatar_path:
        candidate_paths.add(card.avatar_path)
    for ver in card.versions:
        if ver.avatar_path:
            candidate_paths.add(ver.avatar_path)

    for rel_path in candidate_paths:
        # Check if any other card still references this file
        other_card = db.execute(
            select(Card.id).where(Card.id != card.id, Card.avatar_path == rel_path)
        ).first()
        if other_card is not None:
            continue
        full_path = settings.data_dir / rel_path
        if full_path.exists() and full_path.is_file():
            full_path.unlink(missing_ok=True)
        _cleanup_thumbs_for_rel_path(settings, rel_path)


def permanent_delete_cards(
    db: Session,
    settings: Settings,
    card_ids: list[str],
) -> tuple[int, list[str]]:
    affected = 0
    skipped: list[str] = []
    for cid in card_ids:
        card = _load_card_with_relations(db, cid)
        if card is None:
            skipped.append(cid)
            continue
        _delete_avatar_files_for_card(db, settings, card)
        db.delete(card)
        affected += 1
    db.commit()
    return affected, skipped


def empty_trash(db: Session, settings: Settings) -> int:
    trashed = db.execute(select(Card.id).where(Card.is_deleted.is_(True))).scalars().all()
    if not trashed:
        return 0
    affected, _ = permanent_delete_cards(db, settings, list(trashed))
    return affected


def export_card_bytes(
    db: Session,
    settings: Settings,
    card_id: str,
    fmt: str = "png",
) -> tuple[bytes, str, str] | None:
    card = db.get(Card, card_id)
    if card is None:
        return None
    safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_", " ") else "_" for ch in card.name).strip() or "character"
    card_json = card.card_data or {"name": card.name, "description": card.description}

    if fmt == "json":
        payload = json.dumps(card_json, ensure_ascii=False, indent=2).encode("utf-8")
        return payload, f"{safe_name}.json", "application/json; charset=utf-8"

    if card.avatar_path and (settings.data_dir / card.avatar_path).exists():
        base_png = (settings.data_dir / card.avatar_path).read_bytes()
    else:
        base_png = build_placeholder_png(card.name)

    exported_png = embed_card_in_png(base_png, card_json)
    return exported_png, f"{safe_name}.png", "image/png"


def get_avatar_path(db: Session, settings: Settings, card_id: str) -> Path | None:
    avatar_path = db.scalar(select(Card.avatar_path).where(Card.id == card_id))
    if not avatar_path:
        return None
    full_path = settings.data_dir / avatar_path
    if not full_path.exists():
        return None
    return full_path


def _generate_thumb_for_file(
    settings: Settings,
    orig_path: Path,
    width: int = 480,
) -> tuple[Path, str]:
    """Generate or return a disk-cached WebP (or fallback JPEG) thumbnail preserving full aspect ratio."""
    bucket_w = _normalize_thumb_width(width)
    settings.thumbs_dir.mkdir(parents=True, exist_ok=True)
    orig_mtime = orig_path.stat().st_mtime

    webp_path = settings.thumbs_dir / f"{orig_path.stem}_w{bucket_w}.webp"
    jpg_path = settings.thumbs_dir / f"{orig_path.stem}_w{bucket_w}.jpg"

    def _find_cached() -> tuple[Path, str] | None:
        for candidate, media_type in ((webp_path, "image/webp"), (jpg_path, "image/jpeg")):
            if candidate.exists() and candidate.is_file():
                try:
                    if candidate.stat().st_mtime >= orig_mtime:
                        return candidate, media_type
                except OSError:
                    pass
        return None

    cached = _find_cached()
    if cached is not None:
        return cached

    lock = _get_thumb_lock(f"{orig_path.stem}:w{bucket_w}")
    with lock:
        cached = _find_cached()
        if cached is not None:
            return cached

        try:
            with Image.open(orig_path) as raw_img:
                img = ImageOps.exif_transpose(raw_img)
                if img.mode not in ("RGB", "RGBA"):
                    img = img.convert("RGBA" if "A" in img.getbands() else "RGB")
                img.thumbnail((bucket_w, bucket_w * 2), Image.Resampling.LANCZOS)

                tmp_webp = webp_path.with_name(f"{webp_path.stem}.{uuid.uuid4().hex[:6]}.tmp")
                try:
                    img.save(tmp_webp, format="WEBP", quality=80, method=2)
                    tmp_webp.replace(webp_path)
                    return webp_path, "image/webp"
                except Exception:
                    tmp_webp.unlink(missing_ok=True)
                    rgb_img = img.convert("RGB")
                    tmp_jpg = jpg_path.with_name(f"{jpg_path.stem}.{uuid.uuid4().hex[:6]}.tmp")
                    try:
                        rgb_img.save(tmp_jpg, format="JPEG", quality=82, optimize=True)
                        tmp_jpg.replace(jpg_path)
                        return jpg_path, "image/jpeg"
                    except Exception:
                        tmp_jpg.unlink(missing_ok=True)
                        return orig_path, "image/png"
        except Exception:
            return orig_path, "image/png"


def get_or_create_avatar_thumb(
    db: Session,
    settings: Settings,
    card_id: str,
    width: int = 480,
) -> tuple[Path, str] | None:
    """Return a disk-cached WebP (or fallback JPEG) thumbnail preserving full aspect ratio."""
    orig_path = get_avatar_path(db, settings, card_id)
    if orig_path is None:
        return None
    return _generate_thumb_for_file(settings, orig_path, width=width)
