from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.db.models import Preset
from app.schemas import (
    PresetDetail,
    PresetImportResult,
    PresetListResponse,
    PresetSummary,
    PresetUpdate,
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _detect_preset_category(content: dict[str, Any]) -> str:
    keys = set(content.keys())
    if {"temperature", "top_p", "prompts", "prompt_order"} & keys:
        return "chat"
    if {"input_sequence", "output_sequence", "system_sequence"} & keys:
        return "instruct"
    if {"story_string", "chat_start", "example_separator"} & keys:
        return "context"
    if {"content", "system_prompt"} <= keys or "sysprompt" in keys:
        return "sysprompt"
    return "other"


def preset_to_summary(preset: Preset) -> PresetSummary:
    return PresetSummary(
        id=preset.id,
        name=preset.name,
        platform=preset.platform,
        category=preset.category,
        description=preset.description,
        tags=list(preset.tags or []),
        file_size=preset.file_size,
        created_at=preset.created_at,
        updated_at=preset.updated_at,
    )


def preset_to_detail(preset: Preset) -> PresetDetail:
    return PresetDetail(**preset_to_summary(preset).model_dump(), content=preset.content or {})


def import_preset_file(
    db: Session,
    filename: str,
    raw_bytes: bytes,
    *,
    platform: str = "sillytavern",
    category: str = "auto",
    extra_tags: list[str] | None = None,
) -> PresetImportResult:
    try:
        decoded = raw_bytes.decode("utf-8-sig")
        content = json.loads(decoded)
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        return PresetImportResult(filename=filename, success=False, error=f"Invalid JSON: {exc}")

    if not isinstance(content, dict):
        return PresetImportResult(
            filename=filename,
            success=False,
            error="Preset JSON root must be an object.",
        )

    stem = Path(filename).stem or "Untitled Preset"
    name = str(content.get("name") or stem).strip()[:255] or stem
    description = str(content.get("description") or "")
    resolved_category = _detect_preset_category(content) if category == "auto" else category
    resolved_platform = platform if platform in {"sillytavern", "rphub", "both"} else "sillytavern"
    tags = []
    seen = set()
    for t in extra_tags or []:
        cleaned = t.strip()
        if cleaned and cleaned.lower() not in seen:
            seen.add(cleaned.lower())
            tags.append(cleaned)

    now = _utcnow()
    preset = Preset(
        id=str(uuid.uuid4()),
        name=name,
        platform=resolved_platform,
        category=resolved_category,
        description=description,
        content=content,
        tags=tags,
        file_size=len(raw_bytes),
        created_at=now,
        updated_at=now,
    )
    db.add(preset)
    db.commit()
    db.refresh(preset)
    return PresetImportResult(filename=filename, success=True, preset=preset_to_summary(preset))


def list_presets(
    db: Session,
    *,
    platform: str = "all",
    category: str = "all",
    tag: str = "",
    q: str = "",
) -> PresetListResponse:
    stmt = select(Preset).order_by(Preset.updated_at.desc(), Preset.created_at.desc())
    if platform in {"sillytavern", "rphub", "both"}:
        stmt = stmt.where(Preset.platform == platform)
    if category and category != "all":
        stmt = stmt.where(Preset.category == category)
    if q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(or_(Preset.name.ilike(pattern), Preset.description.ilike(pattern)))

    presets = db.execute(stmt).scalars().all()
    if tag.strip():
        needle = tag.strip().lower()
        presets = [p for p in presets if any(t.lower() == needle for t in (p.tags or []))]

    return PresetListResponse(
        items=[preset_to_summary(p) for p in presets],
        total=len(presets),
    )


def get_preset_detail(db: Session, preset_id: str) -> PresetDetail | None:
    preset = db.get(Preset, preset_id)
    if preset is None:
        return None
    return preset_to_detail(preset)


def update_preset(db: Session, preset_id: str, payload: PresetUpdate) -> PresetDetail | None:
    preset = db.get(Preset, preset_id)
    if preset is None:
        return None
    if payload.name is not None:
        preset.name = payload.name.strip()
    if payload.platform is not None:
        preset.platform = payload.platform
    if payload.category is not None:
        preset.category = payload.category.strip()
    if payload.description is not None:
        preset.description = payload.description
    if payload.tags is not None:
        seen = set()
        cleaned_tags = []
        for t in payload.tags:
            c = t.strip()
            if c and c.lower() not in seen:
                seen.add(c.lower())
                cleaned_tags.append(c)
        preset.tags = cleaned_tags
    if payload.content is not None:
        preset.content = payload.content
        preset.file_size = len(json.dumps(payload.content, ensure_ascii=False).encode("utf-8"))
    preset.updated_at = _utcnow()
    db.commit()
    db.refresh(preset)
    return preset_to_detail(preset)


def delete_presets(db: Session, preset_ids: list[str]) -> tuple[int, list[str]]:
    affected = 0
    skipped: list[str] = []
    for pid in preset_ids:
        preset = db.get(Preset, pid)
        if preset is None:
            skipped.append(pid)
            continue
        db.delete(preset)
        affected += 1
    db.commit()
    return affected, skipped


def export_preset_bytes(db: Session, preset_id: str) -> tuple[bytes, str] | None:
    preset = db.get(Preset, preset_id)
    if preset is None:
        return None
    safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_", " ") else "_" for ch in preset.name).strip() or "preset"
    raw = json.dumps(preset.content or {}, ensure_ascii=False, indent=2).encode("utf-8")
    return raw, f"{safe_name}.json"
