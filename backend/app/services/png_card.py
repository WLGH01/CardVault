from __future__ import annotations

import base64
import binascii
import json
import struct
import zlib
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
CARD_TEXT_KEYWORDS = {"chara", "ccv3"}


class CardParseError(ValueError):
    """Raised when a PNG or JSON character card cannot be parsed."""


@dataclass(slots=True)
class ParsedCard:
    name: str
    description: str
    creator: str
    source_format: str
    card_data: dict[str, Any]
    tags: list[str]
    is_png: bool


def _decode_base64_json(encoded: str) -> dict[str, Any]:
    cleaned = "".join(encoded.strip().split())
    if not cleaned:
        raise CardParseError("Empty character metadata chunk.")
    padding = (-len(cleaned)) % 4
    if padding:
        cleaned += "=" * padding
    try:
        raw_json = base64.b64decode(cleaned, validate=False)
    except (binascii.Error, ValueError) as exc:
        raise CardParseError(f"Invalid base64 character metadata: {exc}") from exc
    try:
        decoded = raw_json.decode("utf-8")
    except UnicodeDecodeError:
        decoded = raw_json.decode("utf-8", errors="replace")
    try:
        payload = json.loads(decoded)
    except json.JSONDecodeError as exc:
        raise CardParseError(f"Invalid JSON inside character metadata: {exc}") from exc
    if not isinstance(payload, dict):
        raise CardParseError("Character card metadata must be a JSON object.")
    return payload


def _iter_png_chunks(raw_bytes: bytes) -> list[tuple[bytes, bytes]]:
    if not raw_bytes.startswith(PNG_SIGNATURE):
        raise CardParseError("Not a valid PNG file (missing PNG signature).")
    pos = len(PNG_SIGNATURE)
    chunks: list[tuple[bytes, bytes]] = []
    while pos < len(raw_bytes):
        if pos + 8 > len(raw_bytes):
            raise CardParseError("Truncated PNG chunk header.")
        length, chunk_type = struct.unpack(">I4s", raw_bytes[pos : pos + 8])
        pos += 8
        if pos + length + 4 > len(raw_bytes):
            raise CardParseError("Truncated PNG chunk body.")
        data = raw_bytes[pos : pos + length]
        pos += length
        (crc_actual,) = struct.unpack(">I", raw_bytes[pos : pos + 4])
        pos += 4
        crc_expected = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
        if crc_actual != crc_expected:
            raise CardParseError(f"Corrupted PNG chunk CRC for {chunk_type.decode('latin1', errors='replace')}.")
        chunks.append((chunk_type, data))
        if chunk_type == b"IEND":
            break
    if not chunks or chunks[-1][0] != b"IEND":
        raise CardParseError("PNG missing IEND chunk.")
    return chunks


def _extract_text_chunk_kv(chunk_type: bytes, data: bytes) -> tuple[str, str] | None:
    if chunk_type == b"tEXt":
        sep = data.find(b"\x00")
        if sep <= 0:
            return None
        keyword = data[:sep].decode("latin1")
        text = data[sep + 1 :].decode("latin1")
        return keyword, text

    if chunk_type == b"zTXt":
        sep = data.find(b"\x00")
        if sep <= 0 or sep + 2 > len(data):
            return None
        keyword = data[:sep].decode("latin1")
        compression_method = data[sep + 1]
        if compression_method != 0:
            return None
        try:
            text = zlib.decompress(data[sep + 2 :]).decode("latin1")
        except zlib.error:
            return None
        return keyword, text

    if chunk_type == b"iTXt":
        sep = data.find(b"\x00")
        if sep <= 0 or sep + 3 > len(data):
            return None
        keyword = data[:sep].decode("latin1")
        comp_flag = data[sep + 1]
        comp_method = data[sep + 2]
        rest = data[sep + 3 :]
        lang_end = rest.find(b"\x00")
        if lang_end < 0:
            return None
        rest = rest[lang_end + 1 :]
        trans_end = rest.find(b"\x00")
        if trans_end < 0:
            return None
        text_bytes = rest[trans_end + 1 :]
        if comp_flag == 1:
            if comp_method != 0:
                return None
            try:
                text_bytes = zlib.decompress(text_bytes)
            except zlib.error:
                return None
        text = text_bytes.decode("utf-8", errors="replace")
        return keyword, text

    return None


def _build_png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    length = struct.pack(">I", len(data))
    crc = struct.pack(">I", zlib.crc32(chunk_type + data) & 0xFFFFFFFF)
    return length + chunk_type + data + crc


def _build_text_chunk(keyword: str, value: str) -> bytes:
    payload = keyword.encode("latin1") + b"\x00" + value.encode("latin1")
    return _build_png_chunk(b"tEXt", payload)


def _extract_tags(card_data: dict[str, Any]) -> list[str]:
    candidates: list[Any] = []
    data_section = card_data.get("data")
    if isinstance(data_section, dict):
        if isinstance(data_section.get("tags"), list):
            candidates.extend(data_section["tags"])
        extensions = data_section.get("extensions")
        if isinstance(extensions, dict) and isinstance(extensions.get("tags"), list):
            candidates.extend(extensions["tags"])
    if isinstance(card_data.get("tags"), list):
        candidates.extend(card_data["tags"])

    seen: set[str] = set()
    cleaned: list[str] = []
    for item in candidates:
        if not isinstance(item, str):
            continue
        tag = item.strip()
        if not tag:
            continue
        lowered = tag.lower()
        if lowered in seen:
            continue
        seen.add(lowered)
        cleaned.append(tag[:120])
    return cleaned


def _normalize_card_payload(
    card_data: dict[str, Any],
    *,
    is_png: bool,
    has_ccv3: bool = False,
    fallback_name: str = "Untitled Character",
) -> ParsedCard:
    spec = str(card_data.get("spec") or "").strip().lower()
    data_section = card_data.get("data") if isinstance(card_data.get("data"), dict) else None

    if spec == "chara_card_v3" or has_ccv3:
        fmt = "png_v3" if is_png else "json_v3"
    else:
        fmt = "png_v2" if is_png else "json_v2"

    source_obj = data_section if data_section is not None else card_data
    name = str(source_obj.get("name") or card_data.get("name") or fallback_name).strip()
    if not name:
        name = fallback_name
    description = str(source_obj.get("description") or card_data.get("description") or "")
    creator = str(source_obj.get("creator") or card_data.get("creator") or "").strip()
    tags = _extract_tags(card_data)

    return ParsedCard(
        name=name[:255],
        description=description,
        creator=creator[:255],
        source_format=fmt,
        card_data=card_data,
        tags=tags,
        is_png=is_png,
    )


def parse_png_card(raw_bytes: bytes, fallback_name: str = "Untitled Character") -> ParsedCard:
    """Parse a SillyTavern PNG character card (V2 chara / V3 ccv3) without altering image data."""
    chunks = _iter_png_chunks(raw_bytes)
    try:
        with Image.open(BytesIO(raw_bytes)) as img:
            img.verify()
    except Exception as exc:
        raise CardParseError(f"Invalid PNG image data: {exc}") from exc

    found: dict[str, str] = {}
    for chunk_type, data in chunks:
        if chunk_type not in (b"tEXt", b"zTXt", b"iTXt"):
            continue
        kv = _extract_text_chunk_kv(chunk_type, data)
        if kv is None:
            continue
        keyword, value = kv
        lowered = keyword.lower()
        if lowered in CARD_TEXT_KEYWORDS:
            found[lowered] = value

    if not found:
        raise CardParseError("PNG does not contain 'ccv3' or 'chara' character card metadata.")

    has_ccv3 = "ccv3" in found
    selected_raw = found.get("ccv3") or found["chara"]
    payload = _decode_base64_json(selected_raw)
    return _normalize_card_payload(
        payload,
        is_png=True,
        has_ccv3=has_ccv3,
        fallback_name=fallback_name,
    )


def parse_json_card(raw_bytes: bytes, fallback_name: str = "Untitled Character") -> ParsedCard:
    """Parse a JSON character card (V1/V2/V3)."""
    try:
        decoded = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise CardParseError(f"JSON file is not valid UTF-8: {exc}") from exc
    try:
        payload = json.loads(decoded)
    except json.JSONDecodeError as exc:
        raise CardParseError(f"Invalid JSON character file: {exc}") from exc
    if not isinstance(payload, dict):
        raise CardParseError("Character JSON root must be an object.")

    # Verify it looks like a character card (either V2/V3 with data/spec or V1 with character fields)
    data_obj = payload.get("data")
    looks_like_card = (
        isinstance(data_obj, dict)
        or "spec" in payload
        or any(k in payload for k in ("name", "char_name", "first_mes", "description", "personality"))
    )
    if not looks_like_card:
        raise CardParseError("JSON does not match SillyTavern character card structure.")

    if "name" not in payload and "char_name" in payload and isinstance(payload["char_name"], str):
        payload = {**payload, "name": payload["char_name"]}

    return _normalize_card_payload(
        payload,
        is_png=False,
        has_ccv3=str(payload.get("spec") or "").lower() == "chara_card_v3",
        fallback_name=fallback_name,
    )


def parse_card_file(filename: str, raw_bytes: bytes) -> ParsedCard:
    """Detect format (PNG vs JSON) and parse character card metadata."""
    fallback = Path(filename).stem or "Untitled Character"
    if raw_bytes.startswith(PNG_SIGNATURE) or filename.lower().endswith(".png"):
        return parse_png_card(raw_bytes, fallback_name=fallback)
    if filename.lower().endswith(".json") or raw_bytes.lstrip().startswith(b"{"):
        return parse_json_card(raw_bytes, fallback_name=fallback)
    raise CardParseError(f"Unsupported character card file format: {filename}")


def embed_card_in_png(png_bytes: bytes, card_data: dict[str, Any]) -> bytes:
    """Losslessly re-embed character JSON into PNG tEXt chunks without re-encoding pixels."""
    chunks = _iter_png_chunks(png_bytes)
    kept_chunks: list[bytes] = []

    for chunk_type, data in chunks:
        if chunk_type == b"IEND":
            continue
        if chunk_type in (b"tEXt", b"zTXt", b"iTXt"):
            kv = _extract_text_chunk_kv(chunk_type, data)
            if kv is not None and kv[0].lower() in CARD_TEXT_KEYWORDS:
                continue
        kept_chunks.append(_build_png_chunk(chunk_type, data))

    json_bytes = json.dumps(card_data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    encoded_b64 = base64.b64encode(json_bytes).decode("ascii")

    injected_chunks = [_build_text_chunk("chara", encoded_b64)]
    if str(card_data.get("spec") or "").lower() == "chara_card_v3":
        injected_chunks.append(_build_text_chunk("ccv3", encoded_b64))

    iend_chunk = _build_png_chunk(b"IEND", b"")
    return PNG_SIGNATURE + b"".join(kept_chunks) + b"".join(injected_chunks) + iend_chunk


def build_placeholder_png(name: str) -> bytes:
    """Generate a clean 512x768 PNG cover for JSON-only cards exported as PNG."""
    img = Image.new("RGB", (512, 768), color=(24, 28, 42))
    draw = ImageDraw.Draw(img)
    draw.rectangle([24, 24, 488, 744], outline=(99, 102, 241), width=3)
    draw.text((48, 340), (name or "CardVault")[:28], fill=(226, 232, 240))
    draw.text((48, 380), "CardVault Character Card", fill=(148, 163, 184))
    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
