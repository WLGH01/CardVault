from __future__ import annotations

import json
import zipfile
from io import BytesIO
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import Settings
from app.main import create_app
from app.services.png_card import embed_card_in_png, parse_png_card


def _make_png(color: tuple[int, int, int] = (30, 90, 140), size: tuple[int, int] = (32, 32)) -> bytes:
    img = Image.new("RGB", size, color=color)
    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_card_png(
    name: str,
    tags: list[str],
    *,
    color: tuple[int, int, int] = (30, 90, 140),
    extra_ext: dict | None = None,
) -> bytes:
    extensions = {"regex_scripts": []}
    if extra_ext:
        extensions.update(extra_ext)
    payload = {
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": {
            "name": name,
            "description": f"{name} original desc",
            "personality": "Calm",
            "scenario": "Library",
            "first_mes": f"Hello from {name}.",
            "mes_example": "",
            "alternate_greetings": ["Alt 1"],
            "creator": "Tester",
            "tags": tags,
            "character_book": {"name": "Book", "entries": []},
            "extensions": extensions,
        },
    }
    return embed_card_in_png(_make_png(color=color), payload)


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


def test_deep_editor_avatar_and_version_restore(client):
    tc, settings = client
    v1_png = _make_card_png(
        "Seraphina",
        ["Fantasy", "Elf"],
        color=(10, 50, 100),
        extra_ext={"custom_plugin_flag": {"keep": True}},
    )
    imp = tc.post(
        "/api/cards/import",
        files=[("files", ("seraphina.png", v1_png, "image/png"))],
        data={"platform_support": "both"},
    ).json()
    card_id = imp["results"][0]["card"]["id"]

    # Initial version v1 exists
    versions = tc.get(f"/api/cards/{card_id}/versions").json()
    assert len(versions) == 1
    v1_id = versions[0]["id"]
    assert versions[0]["version_number"] == 1

    # Upload a new JPEG avatar (converted to PNG) and verify old avatar file stays for v1
    jpg_buf = BytesIO()
    Image.new("RGB", (48, 48), color=(200, 30, 30)).save(jpg_buf, format="JPEG")
    av_res = tc.post(
        f"/api/cards/{card_id}/avatar",
        files={"file": ("new_cover.jpg", jpg_buf.getvalue(), "image/jpeg")},
    )
    assert av_res.status_code == 200
    assert (settings.avatars_dir / f"{card_id}.png").exists()  # kept for v1 snapshot
    assert tc.get(f"/api/cards/{card_id}/avatar").status_code == 200

    # Deep edit with lorebook, regex, alternate_greetings, and create_version=True -> v2
    save_res = tc.put(
        f"/api/cards/{card_id}/content",
        json={
            "name": "Seraphina V2",
            "description": "Expanded lore description",
            "personality": "Wise & witty",
            "scenario": "Astral Spire",
            "first_mes": "Welcome to the Spire.",
            "alternate_greetings": ["Alt A", "Alt B"],
            "tags": ["Fantasy", "Arcane"],
            "character_book": {
                "name": "Spire Lore",
                "scan_depth": 6,
                "token_budget": 800,
                "entries": [
                    {
                        "id": 1,
                        "keys": ["spire", "tower"],
                        "comment": "Tower entry",
                        "content": "The tower floats above the clouds.",
                        "enabled": True,
                    }
                ],
            },
            "regex_scripts": [
                {
                    "id": "r1",
                    "scriptName": "Strip thoughts",
                    "findRegex": "/<thought>[\\s\\S]*?<\\/thought>/g",
                    "replaceString": "",
                    "placement": [2],
                    "disabled": False,
                }
            ],
            "create_version": True,
            "version_note": "Added lorebook & regex",
        },
    )
    assert save_res.status_code == 200
    saved = save_res.json()
    assert saved["name"] == "Seraphina V2"
    assert saved["lorebook_count"] == 1
    assert saved["regex_count"] == 1
    assert saved["alt_greetings_count"] == 2
    # Unknown third-party extension keys must survive editor save
    assert saved["card_data"]["data"]["extensions"]["custom_plugin_flag"] == {"keep": True}

    # Export PNG reflects updated fields
    exported_png = tc.get(f"/api/cards/{card_id}/export?format=png").content
    reparsed = parse_png_card(exported_png)
    assert reparsed.name == "Seraphina V2"
    assert "Arcane" in reparsed.tags

    # Manual snapshot v3
    snap3 = tc.post(f"/api/cards/{card_id}/versions", json={"note": "Manual checkpoint"})
    assert snap3.status_code == 201
    assert snap3.json()["version_number"] == 3

    # Restore v1 -> automatically creates v4 safety backup of V2 state
    restore_res = tc.post(f"/api/cards/{card_id}/versions/{v1_id}/restore")
    assert restore_res.status_code == 200
    restored = restore_res.json()
    assert restored["restored_from_version"] == 1
    assert restored["auto_backup_version"]["version_number"] == 4
    assert restored["card"]["name"] == "Seraphina"
    assert restored["card"]["lorebook_count"] == 0
    assert restored["card"]["regex_count"] == 0
    tag_names = {t["name"] for t in restored["card"]["tags"]}
    assert tag_names == {"Fantasy", "Elf"}

    # Delete manual v3 snapshot (no unique avatar deletion breaks v1/v4)
    del_v3 = tc.delete(f"/api/cards/{card_id}/versions/{snap3.json()['id']}")
    assert del_v3.status_code == 200
    assert len(tc.get(f"/api/cards/{card_id}/versions").json()) == 3


def test_gacha_pool_filtering(client):
    tc, _ = client
    cards_spec = [
        ("ST-Only-1", "sillytavern", ["Fantasy", "Mage"], 4.5),
        ("ST-Only-2", "sillytavern", ["Fantasy"], 3.0),
        ("RP-Only-1", "rphub", ["SciFi"], 4.0),
        ("Both-1", "both", ["Fantasy", "Mage"], 5.0),
        ("Both-2", "both", ["SciFi"], 2.0),
    ]
    for name, plat, tags, rating in cards_spec:
        png = _make_card_png(name, tags)
        res = tc.post(
            "/api/cards/import",
            files=[("files", (f"{name}.png", png, "image/png"))],
            data={"platform_support": plat},
        ).json()
        cid = res["results"][0]["card"]["id"]
        tc.patch(f"/api/cards/{cid}", json={"rating": rating})

    # All pool draws 3 unique cards
    draw_all = tc.post("/api/gacha/draw", json={"pool": "all", "count": 3}).json()
    assert draw_all["pool_total"] == 5
    assert len(draw_all["drawn"]) == 3
    assert len({c["id"] for c in draw_all["drawn"]}) == 3

    # SillyTavern strict_platform_only excludes "both"
    draw_st_strict = tc.post(
        "/api/gacha/draw",
        json={"pool": "sillytavern", "strict_platform_only": True, "count": 3},
    ).json()
    assert draw_st_strict["pool_total"] == 2
    assert len(draw_st_strict["drawn"]) == 2
    assert all(c["platform_support"] == "sillytavern" for c in draw_st_strict["drawn"])

    # Tag AND + min_rating filter
    draw_filtered = tc.post(
        "/api/gacha/draw",
        json={
            "pool": "sillytavern",
            "tags": ["Fantasy", "Mage"],
            "tag_mode": "and",
            "min_rating": 4.5,
            "count": 3,
        },
    ).json()
    assert draw_filtered["pool_total"] == 2
    assert {c["name"] for c in draw_filtered["drawn"]} == {"ST-Only-1", "Both-1"}


def test_cvbak_backup_inspect_and_full_restore(client):
    tc, settings = client
    png = _make_card_png("BackupHero", ["Archive"])
    imp = tc.post(
        "/api/cards/import",
        files=[("files", ("hero.png", png, "image/png"))],
        data={"platform_support": "both"},
    ).json()
    hero_id = imp["results"][0]["card"]["id"]

    preset_raw = json.dumps({"name": "SavedPreset", "temperature": 0.85}).encode("utf-8")
    tc.post(
        "/api/presets/import",
        files=[("files", ("saved.json", preset_raw, "application/json"))],
        data={"platform": "sillytavern"},
    )

    # Export .cvbak
    exp_res = tc.get("/api/backup/export")
    assert exp_res.status_code == 200
    cvbak_bytes = exp_res.content
    assert not any(settings.exports_dir.iterdir())

    with zipfile.ZipFile(BytesIO(cvbak_bytes), "r") as zf:
        names = set(zf.namelist())
        assert "manifest.json" in names
        assert "database/cardvault.db" in names
        assert f"cards/avatars/{hero_id}.png" in names
        assert any(n.startswith("presets/") and n.endswith(".json") for n in names)

    # Inspect valid archive
    ins_ok = tc.post(
        "/api/backup/inspect",
        files={"file": ("backup.cvbak", cvbak_bytes, "application/zip")},
    ).json()
    assert ins_ok["valid"] is True
    assert ins_ok["manifest"]["counts"]["cards"] == 1
    assert ins_ok["manifest"]["counts"]["presets"] == 1

    # Inspect corrupted archive fails gracefully
    ins_bad = tc.post(
        "/api/backup/inspect",
        files={"file": ("bad.cvbak", b"not-a-zip", "application/zip")},
    ).json()
    assert ins_bad["valid"] is False

    # Mutate live database & delete card permanently
    tc.delete(f"/api/cards/{hero_id}")
    tc.post("/api/trash/empty")
    assert tc.get("/api/cards").json()["total"] == 0
    assert not (settings.avatars_dir / f"{hero_id}.png").exists()

    # Restore from .cvbak
    rest_res = tc.post(
        "/api/backup/restore",
        files={"file": ("backup.cvbak", cvbak_bytes, "application/zip")},
    )
    assert rest_res.status_code == 200
    rest_body = rest_res.json()
    assert rest_body["restored"] is True
    assert rest_body["auto_backup_filename"].startswith("auto_pre_restore_")
    assert (settings.backups_dir / rest_body["auto_backup_filename"]).exists()

    # Verify restored state & WAL mode
    assert tc.get("/api/cards").json()["total"] == 1
    assert tc.get(f"/api/cards/{hero_id}").json()["name"] == "BackupHero"
    assert (settings.avatars_dir / f"{hero_id}.png").exists()
    assert tc.get("/api/presets").json()["total"] == 1
    assert tc.get("/api/health").json()["wal"] is True

    # Backup history lists the auto pre-restore backup
    hist = tc.get("/api/backup/history").json()
    assert any(h["filename"] == rest_body["auto_backup_filename"] and h["is_auto_backup"] for h in hist)
