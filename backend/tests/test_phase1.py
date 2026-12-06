from __future__ import annotations

import base64
import json
import struct
import zlib
from io import BytesIO
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import Settings
from app.main import create_app
from app.services.png_card import embed_card_in_png, parse_png_card


def _make_base_png(width: int = 32, height: int = 32, color: tuple[int, int, int] = (40, 80, 160)) -> bytes:
    img = Image.new("RGB", (width, height), color=color)
    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _extract_png_chunks(raw: bytes) -> list[tuple[bytes, bytes]]:
    sig = b"\x89PNG\r\n\x1a\n"
    assert raw.startswith(sig)
    pos = len(sig)
    out = []
    while pos < len(raw):
        length, ctype = struct.unpack(">I4s", raw[pos : pos + 8])
        pos += 8
        data = raw[pos : pos + length]
        pos += length + 4
        out.append((ctype, data))
        if ctype == b"IEND":
            break
    return out


def _inject_itxt_chunk(raw_png: bytes, keyword: str, text_value: str, compressed: bool = False) -> bytes:
    chunks = _extract_png_chunks(raw_png)
    kept = []
    for ctype, data in chunks:
        if ctype == b"IEND":
            continue
        length = struct.pack(">I", len(data))
        crc = struct.pack(">I", zlib.crc32(ctype + data) & 0xFFFFFFFF)
        kept.append(length + ctype + data + crc)

    raw_text = text_value.encode("utf-8")
    if compressed:
        raw_text = zlib.compress(raw_text)
    itxt_data = (
        keyword.encode("latin1")
        + b"\x00"
        + (b"\x01" if compressed else b"\x00")
        + b"\x00\x00\x00"
        + raw_text
    )
    itxt_chunk = (
        struct.pack(">I", len(itxt_data))
        + b"iTXt"
        + itxt_data
        + struct.pack(">I", zlib.crc32(b"iTXt" + itxt_data) & 0xFFFFFFFF)
    )
    iend_chunk = (
        struct.pack(">I", 0)
        + b"IEND"
        + struct.pack(">I", zlib.crc32(b"IEND") & 0xFFFFFFFF)
    )
    return b"\x89PNG\r\n\x1a\n" + b"".join(kept) + itxt_chunk + iend_chunk


def _make_v2_png(name: str, tags: list[str]) -> bytes:
    payload = {
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": {
            "name": name,
            "description": f"{name} description",
            "personality": "Brave",
            "scenario": "Fantasy realm",
            "first_mes": f"Hello, I am {name}.",
            "alternate_greetings": ["Alt greeting 1"],
            "creator": "Tester",
            "tags": tags,
            "character_book": {"entries": [{"keys": ["magic"], "content": "Lore 1"}]},
            "extensions": {"regex_scripts": [{"id": "r1", "scriptName": "Clean"}]},
        },
    }
    return embed_card_in_png(_make_base_png(), payload)


def _make_v3_itxt_png(name: str, tags: list[str]) -> bytes:
    payload = {
        "spec": "chara_card_v3",
        "spec_version": "3.0",
        "data": {
            "name": name,
            "description": f"{name} v3 description",
            "first_mes": "Greetings from V3!",
            "creator": "V3Author",
            "tags": tags,
        },
    }
    b64 = base64.b64encode(json.dumps(payload).encode("utf-8")).decode("ascii")
    return _inject_itxt_chunk(_make_base_png(color=(120, 40, 90)), "ccv3", b64, compressed=True)


@pytest.fixture()
def client(tmp_path: Path):
    settings = Settings(
        data_dir=tmp_path / "data",
        static_dir=tmp_path / "no_static",
        api_key="test-key",
    )
    app = create_app(settings)
    with TestClient(app) as tc:
        yield tc, settings


def test_health_wal_mode(client):
    tc, _ = client
    res = tc.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["wal"] is True


def test_png_v2_v3_parsing_and_lossless_export(client):
    tc, settings = client
    v2_png = _make_v2_png("Aria", ["Fantasy", "Mage"])
    v3_png = _make_v3_itxt_png("Nyx", ["SciFi", "Android"])
    json_card = json.dumps(
        {
            "spec": "chara_card_v2",
            "data": {
                "name": "JsonHero",
                "description": "JSON only card",
                "tags": ["Cyberpunk", "Fantasy"],
            },
        }
    ).encode("utf-8")

    res = tc.post(
        "/api/cards/import",
        files=[
            ("files", ("aria.png", v2_png, "image/png")),
            ("files", ("nyx.png", v3_png, "image/png")),
            ("files", ("hero.json", json_card, "application/json")),
            ("files", ("broken.txt", b"not a card", "text/plain")),
        ],
        data={"platform_support": "both", "extra_tags": "ImportedBatch"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["imported_count"] == 3
    assert body["failed_count"] == 1

    aria = body["results"][0]["card"]
    assert aria["source_format"] == "png_v2"
    assert aria["lorebook_count"] == 1
    assert aria["regex_count"] == 1
    assert aria["alt_greetings_count"] == 1
    st_tags = {t["name"]: t["source"] for t in aria["tags"]}
    assert st_tags["Fantasy"] == "st_import"
    assert st_tags["Mage"] == "st_import"
    assert st_tags["ImportedBatch"] == "manual"

    nyx = body["results"][1]["card"]
    assert nyx["source_format"] == "png_v3"

    # Update Aria metadata & verify lossless PNG export preserves pixel/IHDR/IDAT chunks
    patch_res = tc.patch(
        f"/api/cards/{aria['id']}",
        json={"rating": 4.5, "platform_support": "sillytavern", "tags": ["Fantasy", "Edited"]},
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["rating"] == 4.5

    export_res = tc.get(f"/api/cards/{aria['id']}/export?format=png")
    assert export_res.status_code == 200
    exported_bytes = export_res.content

    orig_non_text = [c for c in _extract_png_chunks(v2_png) if c[0] not in (b"tEXt", b"zTXt", b"iTXt")]
    exp_non_text = [c for c in _extract_png_chunks(exported_bytes) if c[0] not in (b"tEXt", b"zTXt", b"iTXt")]
    assert orig_non_text == exp_non_text

    reparsed = parse_png_card(exported_bytes)
    assert "Edited" in reparsed.tags
    assert (settings.avatars_dir / f"{aria['id']}.png").exists()


def test_vault_filters_search_and_trash_lifecycle(client):
    tc, settings = client
    c1 = _make_v2_png("Luna", ["Fantasy", "Healer"])
    c2 = _make_v2_png("Vex", ["Fantasy", "Rogue"])
    imp = tc.post(
        "/api/cards/import",
        files=[
            ("files", ("luna.png", c1, "image/png")),
            ("files", ("vex.png", c2, "image/png")),
        ],
        data={"platform_support": "both"},
    ).json()
    luna_id = imp["results"][0]["card"]["id"]
    vex_id = imp["results"][1]["card"]["id"]

    tc.patch(f"/api/cards/{luna_id}", json={"rating": 5.0, "platform_support": "sillytavern"})
    tc.patch(f"/api/cards/{vex_id}", json={"rating": 2.5, "platform_support": "rphub"})

    # AND filter with 2 tags -> only Luna
    and_res = tc.get("/api/cards?tags=Fantasy&tags=Healer&tag_mode=and").json()
    assert and_res["total"] == 1
    assert and_res["items"][0]["id"] == luna_id

    # OR filter with Healer or Rogue -> both
    or_res = tc.get("/api/cards?tags=Healer&tags=Rogue&tag_mode=or&sort_by=rating&sort_order=desc").json()
    assert or_res["total"] == 2
    assert [x["id"] for x in or_res["items"]] == [luna_id, vex_id]

    # Platform + rating filter
    rated_res = tc.get("/api/cards?min_rating=4.0&platform_support=sillytavern").json()
    assert rated_res["total"] == 1
    assert rated_res["items"][0]["id"] == luna_id

    # Soft delete Vex -> disappears from vault, appears in trash
    del_res = tc.delete(f"/api/cards/{vex_id}")
    assert del_res.status_code == 200
    assert tc.get("/api/cards").json()["total"] == 1
    assert tc.get("/api/trash").json()["total"] == 1

    # Restore Vex -> back in vault
    rest_res = tc.post("/api/trash/restore", json={"card_ids": [vex_id]})
    assert rest_res.json()["affected_count"] == 1
    assert tc.get("/api/cards").json()["total"] == 2

    # Soft delete again then permanent delete -> removes avatar file from disk
    tc.post("/api/cards/batch-delete", json={"card_ids": [vex_id]})
    vex_avatar = settings.avatars_dir / f"{vex_id}.png"
    assert vex_avatar.exists()
    perm = tc.post("/api/trash/permanent-delete", json={"card_ids": [vex_id]})
    assert perm.json()["affected_count"] == 1
    assert not vex_avatar.exists()


def test_presets_and_dashboard_stats(client):
    tc, _ = client
    p1 = json.dumps({"name": "Claude Default", "temperature": 0.9, "top_p": 0.95}).encode("utf-8")
    p2 = json.dumps({"name": "Llama Instruct", "input_sequence": "<|user|>"}).encode("utf-8")

    imp = tc.post(
        "/api/presets/import",
        files=[
            ("files", ("claude.json", p1, "application/json")),
            ("files", ("llama.json", p2, "application/json")),
        ],
        data={"platform": "sillytavern", "category": "auto", "extra_tags": "Prod"},
    )
    assert imp.status_code == 200
    assert imp.json()["imported_count"] == 2
    p1_id = imp.json()["results"][0]["preset"]["id"]
    assert imp.json()["results"][0]["preset"]["category"] == "chat"
    assert imp.json()["results"][1]["preset"]["category"] == "instruct"

    # Update preset JSON content & export
    patch = tc.patch(
        f"/api/presets/{p1_id}",
        json={"platform": "both", "content": {"name": "Claude Updated", "temperature": 0.7}},
    )
    assert patch.status_code == 200
    exp = tc.get(f"/api/presets/{p1_id}/export")
    assert exp.status_code == 200
    assert json.loads(exp.content)["temperature"] == 0.7

    # Import a card and check dashboard stats
    tc.post(
        "/api/cards/import",
        files=[("files", ("aria.png", _make_v2_png("Aria", ["Hero"]), "image/png"))],
        data={"platform_support": "both"},
    )
    stats = tc.get("/api/dashboard/stats").json()
    assert stats["total_cards"] == 1
    assert stats["total_presets"] == 2
    assert stats["storage_bytes"] > 0
    assert stats["top_tags"][0]["name"] == "Hero"
    assert len(stats["sync_targets"]) == 2
