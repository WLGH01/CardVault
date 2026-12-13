from __future__ import annotations

import json
import random
from io import BytesIO
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import Settings
from app.main import create_app
from app.services.png_card import embed_card_in_png


def _make_large_noisy_png(width: int = 1000, height: int = 1500, seed: int = 42) -> bytes:
    """Create a large multi-hundred-KB PNG card image so thumbnail compression is meaningful."""
    rng = random.Random(seed)
    img = Image.new("RGB", (width, height))
    pixels = [
        (rng.randint(20, 235), rng.randint(20, 235), rng.randint(20, 235))
        for _ in range(width * height)
    ]
    img.putdata(pixels)
    buf = BytesIO()
    img.save(buf, format="PNG")
    payload = {
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": {
            "name": f"Card_{seed}",
            "description": "Large test artwork card",
            "tags": ["Gallery", "HD"],
        },
    }
    return embed_card_in_png(buf.getvalue(), payload)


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


def test_thumbnail_generation_caching_and_cleanup(client):
    tc, settings = client
    large_png = _make_large_noisy_png(width=900, height=1350, seed=7)
    imp = tc.post(
        "/api/cards/import",
        files=[("files", ("poster.png", large_png, "image/png"))],
        data={"platform_support": "both"},
    )
    assert imp.status_code == 200
    card = imp.json()["results"][0]["card"]
    card_id = card["id"]

    assert card["thumb_url"]
    assert "thumb=1" in card["thumb_url"]
    assert "v=" in card["thumb_url"]

    # First fetch generates disk-cached thumbnail with immutable cache header
    thumb_res = tc.get(card["thumb_url"])
    assert thumb_res.status_code == 200
    assert thumb_res.headers["content-type"] in ("image/webp", "image/jpeg")
    assert "max-age=31536000" in thumb_res.headers["cache-control"]
    assert "immutable" in thumb_res.headers["cache-control"]
    assert len(thumb_res.content) < len(large_png)

    # Thumbnail preserves portrait aspect ratio (~2:3) without cropping
    with Image.open(BytesIO(thumb_res.content)) as thumb_img:
        w, h = thumb_img.size
        assert w <= 480
        assert abs((h / w) - 1.5) < 0.05

    cached_files = list(settings.thumbs_dir.glob(f"{card_id}_w*.*"))
    assert len(cached_files) == 1

    # Second fetch hits disk cache
    thumb_res2 = tc.get(card["thumb_url"])
    assert thumb_res2.status_code == 200
    assert thumb_res2.content == thumb_res.content

    # Replace avatar cleans up old thumbnail and issues new versioned thumb_url
    new_png = _make_large_noisy_png(width=800, height=1200, seed=99)
    rep = tc.post(
        f"/api/cards/{card_id}/avatar",
        files=[("file", ("new.png", new_png, "image/png"))],
    )
    assert rep.status_code == 200
    updated_card = rep.json()
    assert updated_card["thumb_url"] != card["thumb_url"]
    assert list(settings.thumbs_dir.glob(f"{card_id}_w*.*")) == []

    # Generate thumb for new avatar, then permanent delete cleans it up too
    tc.get(updated_card["thumb_url"])
    assert len(list(settings.thumbs_dir.iterdir())) >= 1
    tc.delete(f"/api/cards/{card_id}")
    tc.post("/api/trash/permanent-delete", json={"card_ids": [card_id]})
    assert list(settings.thumbs_dir.iterdir()) == []


def test_sql_pagination_and_version_count(client):
    tc, _ = client
    files = []
    for idx in range(15):
        raw = json.dumps(
            {
                "spec": "chara_card_v2",
                "data": {"name": f"Hero_{idx:02d}", "description": f"Bio {idx}", "tags": ["Batch"]},
            }
        ).encode("utf-8")
        files.append(("files", (f"hero_{idx:02d}.json", raw, "application/json")))

    imp = tc.post("/api/cards/import", files=files, data={"platform_support": "both"})
    assert imp.status_code == 200
    assert imp.json()["imported_count"] == 15

    first_id = imp.json()["results"][0]["card"]["id"]
    tc.post(f"/api/cards/{first_id}/versions", json={"note": "v2 snapshot"})

    seen_ids: list[str] = []
    for page in (1, 2, 3):
        res = tc.get(f"/api/cards?page={page}&page_size=5&sort_by=name&sort_order=asc")
        assert res.status_code == 200
        body = res.json()
        assert body["total"] == 15
        assert len(body["items"]) == 5
        seen_ids.extend(item["id"] for item in body["items"])
        for item in body["items"]:
            if item["id"] == first_id:
                assert item["version_count"] == 2
            else:
                assert item["version_count"] == 1

    assert len(set(seen_ids)) == 15


def test_universal_preset_default_platform(client):
    tc, _ = client
    preset_raw = json.dumps({"name": "Universal Chat", "temperature": 0.85, "top_p": 0.9}).encode(
        "utf-8"
    )
    imp = tc.post(
        "/api/presets/import",
        files=[("files", ("universal.json", preset_raw, "application/json"))],
        data={"category": "auto"},
    )
    assert imp.status_code == 200
    body = imp.json()
    assert body["imported_count"] == 1
    assert body["results"][0]["preset"]["platform"] == "both"
    assert body["results"][0]["preset"]["category"] == "chat"


def test_trash_count_and_deferred_card_counts(client):
    tc, _ = client
    card_payload = {
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": {
            "name": "CountHero",
            "description": "Test SQL json counts",
            "alternate_greetings": ["Hi 1", "Hi 2"],
            "character_book": {
                "entries": {
                    "0": {"keys": ["k1"], "content": "c1"},
                    "1": {"keys": ["k2"], "content": "c2"},
                    "2": {"keys": ["k3"], "content": "c3"},
                }
            },
            "extensions": {
                "regex_scripts": [
                    {"id": "r1", "scriptName": "Regex1", "findRegex": "a", "replaceString": "b", "placement": [1], "disabled": False}
                ]
            },
        },
    }
    imp = tc.post(
        "/api/cards/import",
        files=[("files", ("count_hero.json", json.dumps(card_payload).encode("utf-8"), "application/json"))],
        data={"platform_support": "both"},
    )
    assert imp.status_code == 200
    card_id = imp.json()["results"][0]["card"]["id"]

    listed = tc.get("/api/cards").json()["items"][0]
    assert listed["lorebook_count"] == 3
    assert listed["regex_count"] == 1
    assert listed["alt_greetings_count"] == 2

    assert tc.get("/api/trash/count").json()["trash_count"] == 0
    tc.delete(f"/api/cards/{card_id}")
    assert tc.get("/api/trash/count").json()["trash_count"] == 1
