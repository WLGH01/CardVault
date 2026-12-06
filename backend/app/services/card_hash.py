from __future__ import annotations

import hashlib
import json
from typing import Any


def compute_file_md5(raw_bytes: bytes) -> str:
    return hashlib.md5(raw_bytes).hexdigest()


def _canonical_fields(card_data: dict[str, Any] | None) -> dict[str, Any]:
    src = card_data if isinstance(card_data, dict) else {}
    inner = src.get("data") if isinstance(src.get("data"), dict) else src

    def _str_field(key: str) -> str:
        val = inner.get(key)
        if val is None:
            val = src.get(key)
        return str(val or "").strip()

    alt = inner.get("alternate_greetings")
    if not isinstance(alt, list):
        alt = src.get("alternate_greetings")
    alt_clean = [str(item) for item in alt] if isinstance(alt, list) else []

    cb = inner.get("character_book")
    if not isinstance(cb, dict):
        cb = src.get("character_book")
    if isinstance(cb, dict):
        entries = cb.get("entries")
        has_entries = bool(entries) if isinstance(entries, (list, dict)) else False
        cb_name = str(cb.get("name") or "").strip()
        cb_clean: dict[str, Any] | None = cb if (has_entries or cb_name) else None
    else:
        cb_clean = None

    return {
        "name": _str_field("name"),
        "description": _str_field("description"),
        "personality": _str_field("personality"),
        "scenario": _str_field("scenario"),
        "first_mes": _str_field("first_mes"),
        "mes_example": _str_field("mes_example"),
        "creator": _str_field("creator"),
        "creator_notes": _str_field("creator_notes"),
        "system_prompt": _str_field("system_prompt"),
        "post_history_instructions": _str_field("post_history_instructions"),
        "alternate_greetings": alt_clean,
        "character_book": cb_clean,
    }


def _hash_canonical_dict(payload: dict[str, Any]) -> str:
    encoded = json.dumps(
        payload,
        sort_keys=True,
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def compute_content_hash(card_data: dict[str, Any] | None) -> str:
    return _hash_canonical_dict(_canonical_fields(card_data))


def compute_body_hash(card_data: dict[str, Any] | None) -> str | None:
    fields = _canonical_fields(card_data)
    text_len = sum(
        len(fields[k])
        for k in (
            "description",
            "personality",
            "scenario",
            "first_mes",
            "mes_example",
            "system_prompt",
            "post_history_instructions",
        )
    )
    has_alt = len(fields["alternate_greetings"]) > 0
    cb = fields["character_book"]
    has_cb = isinstance(cb, dict) and bool(cb.get("entries"))
    if text_len < 12 and not has_alt and not has_cb:
        return None

    body = {k: v for k, v in fields.items() if k not in ("name", "creator")}
    return _hash_canonical_dict(body)
