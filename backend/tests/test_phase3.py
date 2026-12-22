from __future__ import annotations

import base64
import json
from io import BytesIO
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.core.config import Settings
from app.db.database import get_session_factory
from app.main import create_app
from app.services.png_card import embed_card_in_png, parse_png_card
from app.services.sync_service import (
    auto_sync_targets,
    deploy_cards_to_target,
    pull_from_target,
    remove_cards_from_target,
    test_target_connection as check_target_connection,
)


def _make_card_png(name: str, tags: list[str]) -> bytes:
    img = Image.new("RGB", (32, 32), color=(45, 70, 140))
    buf = BytesIO()
    img.save(buf, format="PNG")
    payload = {
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": {
            "name": name,
            "description": f"{name} desc",
            "first_mes": f"Hi, I am {name}.",
            "tags": tags,
        },
    }
    return embed_card_in_png(buf.getvalue(), payload)


@pytest.fixture()
def client(tmp_path: Path):
    settings = Settings(
        data_dir=tmp_path / "data",
        static_dir=tmp_path / "no_static",
        api_key="phase3-secret-key",
        rphub_poll_seconds=0,
    )
    app = create_app(settings)
    with TestClient(app) as tc:
        yield tc, settings


def test_external_api_key_guard_and_rotation(client):
    tc, _ = client
    assert tc.get("/api/sync/external/ping").status_code == 401
    assert (
        tc.get("/api/sync/external/ping", headers={"X-API-Key": "wrong-key"}).status_code == 401
    )

    ok_res = tc.get(
        "/api/sync/external/ping?target=sillytavern",
        headers={"X-API-Key": "phase3-secret-key"},
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["ok"] is True

    # Rotate key -> old key stops working, new key works
    rot = tc.post("/api/sync/api-key/rotate")
    assert rot.status_code == 200
    new_key = rot.json()["api_key"]
    assert new_key != "phase3-secret-key"
    assert (
        tc.get("/api/sync/external/ping", headers={"X-API-Key": "phase3-secret-key"}).status_code
        == 401
    )
    assert tc.get("/api/sync/external/ping", headers={"X-API-Key": new_key}).status_code == 200


def test_sillytavern_bidirectional_queue_and_safe_remove(client):
    tc, _ = client
    headers = {"X-API-Key": "phase3-secret-key"}

    aria_png = _make_card_png("Aria", ["Fantasy"])
    imp = tc.post(
        "/api/cards/import",
        files=[("files", ("aria.png", aria_png, "image/png"))],
        data={"platform_support": "both"},
    ).json()
    aria_id = imp["results"][0]["card"]["id"]

    # 1. Deploy Aria to SillyTavern -> queued command + pending mapping
    dep = tc.post(
        "/api/sync/deploy",
        json={"target_type": "sillytavern", "card_ids": [aria_id]},
    )
    assert dep.status_code == 200
    assert dep.json()["deployed_count"] == 1
    assert dep.json()["results"][0]["mode"] == "queued"

    ov1 = tc.get("/api/sync/overview").json()
    assert len(ov1["sillytavern_cards"]) == 1
    assert ov1["sillytavern_cards"][0]["sync_state"] == "pending"

    # 2. ST extension polls commands & downloads lossless PNG & ACKs
    cmds = tc.get("/api/sync/external/commands?target=sillytavern", headers=headers).json()
    assert len(cmds) == 1
    assert cmds[0]["action"] == "deploy"
    dl = tc.get(cmds[0]["download_png_url"], headers=headers)
    assert dl.status_code == 200
    assert parse_png_card(dl.content).name == "Aria"

    ack = tc.post(
        f"/api/sync/external/commands/{cmds[0]['id']}/ack",
        headers=headers,
        json={"status": "completed", "remote_id": "Aria.png"},
    )
    assert ack.status_code == 200

    ov2 = tc.get("/api/sync/overview").json()
    assert ov2["sillytavern_cards"][0]["sync_state"] == "synced"
    assert ov2["sillytavern_cards"][0]["remote_id"] == "Aria.png"
    st_cfg = next(t for t in ov2["targets"] if t["type"] == "sillytavern")
    assert st_cfg["status"] == "online"

    # 3. ST extension reports local characters + tags -> tags sync back to CardVault
    rep = tc.post(
        "/api/sync/external/report",
        headers=headers,
        json={
            "target_type": "sillytavern",
            "cards": [
                {"remote_id": "Aria.png", "name": "Aria", "tags": ["Fantasy", "MageFromST"]},
                {"remote_id": "LocalOnly.png", "name": "LocalOnly", "tags": ["New"]},
            ],
        },
    ).json()
    assert rep["matched_count"] == 1
    assert rep["tags_synced_count"] == 1
    assert rep["unmatched_remote_ids"] == ["LocalOnly.png"]
    aria_tags = {t["name"] for t in tc.get(f"/api/cards/{aria_id}").json()["tags"]}
    assert {"Fantasy", "MageFromST"} <= aria_tags

    # 4. ST extension pushes an unmatched local PNG into CardVault
    local_png = _make_card_png("LocalOnly", ["ImportedFromST"])
    push = tc.post(
        "/api/sync/external/push-card",
        headers=headers,
        files={"file": ("LocalOnly.png", local_png, "image/png")},
        data={"target_type": "sillytavern", "remote_id": "LocalOnly.png", "tags": "ExtraTag"},
    )
    assert push.status_code == 200
    local_id = push.json()["card_id"]
    assert tc.get("/api/cards").json()["total"] == 2

    # 5. Remove Aria from ST with also_trash=False -> enqueues remove command, Vault card intact!
    rem = tc.post(
        "/api/sync/remove",
        json={"target_type": "sillytavern", "card_ids": [aria_id], "also_trash": False},
    ).json()
    assert rem["removed_count"] == 1
    assert rem["trashed_count"] == 0
    assert tc.get(f"/api/cards/{aria_id}").json()["is_deleted"] is False

    cmds_after = tc.get("/api/sync/external/commands?target=sillytavern", headers=headers).json()
    assert any(c["action"] == "remove" and c["remote_id"] == "Aria.png" for c in cmds_after)

    # 6. Remove LocalOnly with also_trash=True -> removes mapping AND moves card to Trash
    rem_trash = tc.post(
        "/api/sync/remove",
        json={"target_type": "sillytavern", "card_ids": [local_id], "also_trash": True},
    ).json()
    assert rem_trash["removed_count"] == 1
    assert rem_trash["trashed_count"] == 1
    assert tc.get("/api/trash").json()["total"] == 1


def test_rphub_direct_http_sync_with_mock_transport(client):
    tc, settings = client
    card_png = _make_card_png("Lyra", ["SciFi"])
    imp = tc.post(
        "/api/cards/import",
        files=[("files", ("lyra.png", card_png, "image/png"))],
        data={"platform_support": "both"},
    ).json()
    lyra_id = imp["results"][0]["card"]["id"]

    # Configure RP-Hub endpoint and key
    cfg_res = tc.put(
        "/api/sync/targets/rphub",
        json={"endpoint_url": "http://mock-rphub.local", "api_key": "rp-secret"},
    )
    assert cfg_res.status_code == 200

    remote_store: dict[str, dict] = {}
    calls: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("X-API-Key") == "rp-secret"
        calls.append((request.method, request.url.path))
        if request.url.path == "/api/sync/list" and request.method == "GET":
            return httpx.Response(200, json={"ok": True, "cards": list(remote_store.values())})
        if request.url.path == "/api/sync/import" and request.method == "POST":
            body = json.loads(request.content.decode("utf-8"))
            rid = f"rp_{body['card_id']}"
            remote_store[rid] = {
                "remote_id": rid,
                "card_id": body["card_id"],
                "name": body["name"],
                "tags": body["tags"],
                "card_data": body["card_data"],
            }
            return httpx.Response(200, json={"ok": True, "remote_id": rid})
        if request.url.path == "/api/sync/delete" and request.method == "POST":
            body = json.loads(request.content.decode("utf-8"))
            deleted = 0
            for rid in body.get("remote_ids", []):
                if rid in remote_store:
                    del remote_store[rid]
                    deleted += 1
            return httpx.Response(200, json={"ok": True, "deleted_count": deleted})
        return httpx.Response(404, json={"error": "not found"})

    mock_client = httpx.Client(transport=httpx.MockTransport(handler))
    SessionFactory = get_session_factory()
    with SessionFactory() as db:
        t_res = check_target_connection(db, "rphub", http_client=mock_client)
        assert t_res.reachable is True
        assert t_res.remote_card_count == 0

        dep_res = deploy_cards_to_target(
            db, settings, "rphub", [lyra_id], http_client=mock_client
        )
        assert dep_res.deployed_count == 1
        assert dep_res.results[0].mode == "direct"
        assert dep_res.results[0].remote_id == f"rp_{lyra_id}"

        # Add a card created directly on RP-Hub and pull it into CardVault
        remote_store["rp_remote_only"] = {
            "remote_id": "rp_remote_only",
            "name": "RemoteCreated",
            "tags": ["FromRPHub"],
            "card_data": {
                "spec": "chara_card_v2",
                "data": {"name": "RemoteCreated", "description": "Made in RP-Hub", "tags": ["FromRPHub"]},
            },
        }
        pull_res = pull_from_target(db, settings, "rphub", http_client=mock_client)
        assert pull_res.matched_count == 1
        assert pull_res.imported_count == 1

        # Delete Lyra from RP-Hub without affecting Vault
        rem_res = remove_cards_from_target(
            db, "rphub", [lyra_id], also_trash=False, http_client=mock_client
        )
        assert rem_res.removed_count == 1
        assert rem_res.trashed_count == 0
        assert f"rp_{lyra_id}" not in remote_store

    mock_client.close()
    assert tc.get("/api/cards").json()["total"] == 2
    assert ("POST", "/api/sync/import") in calls
    assert ("POST", "/api/sync/delete") in calls


def test_rphub_pull_downloads_and_backfills_avatars_with_dedup(client):
    tc, settings = client
    cfg_res = tc.put(
        "/api/sync/targets/rphub",
        json={"endpoint_url": "http://mock-rphub.local", "api_key": "rp-avatar-key"},
    )
    assert cfg_res.status_code == 200

    remote_png = _make_card_png("Seraphina", ["RP"])
    phase = {"serve_avatar": False}

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("X-API-Key") == "rp-avatar-key"
        if request.url.path == "/api/sync/list":
            cards = [
                {
                    "remote_id": "rp_seraphina",
                    "name": "Seraphina",
                    "has_avatar": True,
                    "avatar_url": "/api/sync/avatar/rp_seraphina",
                    "tags": ["RP", "Mage"],
                    "card_data": {
                        "spec": "chara_card_v2",
                        "data": {"name": "Seraphina", "description": "Created in RP-Hub", "tags": ["RP", "Mage"]},
                    },
                },
                {
                    "remote_id": "rp_aria",
                    "name": "Aria",
                    "has_avatar": True,
                    "avatar_url": "/api/sync/avatar/rp_aria",
                    "tags": ["Synced"],
                    "card_data": {
                        "spec": "chara_card_v2",
                        "data": {"name": "Aria", "description": "With avatar on first pull", "tags": ["Synced"]},
                    },
                },
            ]
            return httpx.Response(200, json={"ok": True, "cards": cards})
        if request.url.path == "/api/sync/avatar/rp_aria":
            return httpx.Response(200, content=remote_png, headers={"Content-Type": "image/png"})
        if request.url.path == "/api/sync/avatar/rp_seraphina":
            if phase["serve_avatar"]:
                return httpx.Response(200, content=remote_png, headers={"Content-Type": "image/png"})
            return httpx.Response(404, json={"error": "not ready"})
        return httpx.Response(404)

    mock_client = httpx.Client(transport=httpx.MockTransport(handler))
    SessionFactory = get_session_factory()
    with SessionFactory() as db:
        # First pull: Aria gets avatar right away; Seraphina is imported without avatar yet
        res1 = pull_from_target(db, settings, "rphub", http_client=mock_client)
        assert res1.imported_count == 2
        assert res1.matched_count == 0

    cards1 = tc.get("/api/cards").json()["items"]
    aria1 = next(c for c in cards1 if c["name"] == "Aria")
    sera1 = next(c for c in cards1 if c["name"] == "Seraphina")
    assert aria1["has_avatar"] is True
    assert sera1["has_avatar"] is False
    assert tc.get(aria1["avatar_url"]).status_code == 200

    # Second pull once RP-Hub avatar becomes available: no duplicate cards created, Seraphina avatar backfilled
    phase["serve_avatar"] = True
    with SessionFactory() as db:
        res2 = pull_from_target(db, settings, "rphub", http_client=mock_client)
        assert res2.imported_count == 0
        assert res2.matched_count == 2

    mock_client.close()
    assert tc.get("/api/cards").json()["total"] == 2
    sera2 = tc.get(f"/api/cards/{sera1['id']}").json()
    assert sera2["has_avatar"] is True
    assert tc.get(sera2["avatar_url"]).status_code == 200


def test_st_report_same_name_variants_and_push_dedup(client):
    tc, _ = client
    headers = {"X-API-Key": "phase3-secret-key"}

    nora_png = _make_card_png("Nora", ["Original"])
    imp = tc.post(
        "/api/cards/import",
        files=[("files", ("Nora.png", nora_png, "image/png"))],
        data={"platform_support": "sillytavern"},
    ).json()
    nora_id = imp["results"][0]["card"]["id"]

    # Multiple local ST PNG variants sharing the same internal character name & overlapping tags must NOT 500
    rep = tc.post(
        "/api/sync/external/report",
        headers=headers,
        json={
            "target_type": "sillytavern",
            "cards": [
                {"remote_id": "Nora.png", "name": "Nora", "tags": ["Original", "TagA", "TagB"]},
                {"remote_id": "Nora_v2.png", "name": "nora ", "tags": ["TagB", "TagC"]},
            ],
        },
    )
    assert rep.status_code == 200
    rep_body = rep.json()
    assert rep_body["matched_count"] == 2
    assert rep_body["tags_synced_count"] == 3
    assert rep_body["unmatched_remote_ids"] == []

    # Repeat report remains idempotent even with duplicate mappings for Nora
    rep_again = tc.post(
        "/api/sync/external/report",
        headers=headers,
        json={
            "target_type": "sillytavern",
            "cards": [{"remote_id": "Nora.png", "name": "Nora", "tags": ["TagA", "TagD"]}],
        },
    )
    assert rep_again.status_code == 200
    assert rep_again.json()["tags_synced_count"] == 1

    # Pushing a local card with a new remote_id whose parsed character name matches an existing card deduplicates
    variant_png = _make_card_png("Nora", ["FromVariant"])
    push_dup = tc.post(
        "/api/sync/external/push-card",
        headers=headers,
        files={"file": ("Nora_alt.png", variant_png, "image/png")},
        data={"target_type": "sillytavern", "remote_id": "Nora_alt.png", "tags": "ExtraDupTag"},
    )
    assert push_dup.status_code == 200
    push_json = push_dup.json()
    assert push_json["imported"] is False
    assert push_json["matched"] is True
    assert push_json["deduplicated"] is True
    assert push_json["card_id"] == nora_id
    assert tc.get("/api/cards").json()["total"] == 1

    nora_tags = {t["name"] for t in tc.get(f"/api/cards/{nora_id}").json()["tags"]}
    assert {"Original", "TagA", "TagB", "TagC", "TagD", "FromVariant", "ExtraDupTag"} <= nora_tags


def _platform_card(platform, content="The lost library"):
    entry = {"content": content, "keys": ["library"], "enabled": True, "position": "at_depth"}
    data = {"name": "Archivist", "first_mes": "Hello", "character_book": {"entries": [entry]},
            "tags": [platform]}
    if platform == "sillytavern":
        entry.update(position="after_char", id=1, extensions={"depth": 3})
        data.update(creator_notes="Notes", alternate_greetings=["Welcome"])
    return json.dumps({"spec": "chara_card_v2", "data": data}).encode()


@pytest.mark.parametrize("first", ["rphub", "sillytavern"])
def test_cross_platform_worldbook_sync(client, first):
    tc, _ = client
    second = "sillytavern" if first == "rphub" else "rphub"

    def push(platform, remote, content="The lost library"):
        response = tc.post("/api/sync/external/push-card", headers={"X-API-Key": "phase3-secret-key"},
                           files={"file": ("card.json", _platform_card(platform, content))},
                           data={"target_type": platform, "remote_id": remote})
        assert response.status_code == 200
        return response.json()["card_id"]

    cid = push(first, "one")
    assert push(second, "two") == push(second, "two") == cid
    card = tc.get(f"/api/cards/{cid}").json()
    assert card["platform_support"] == "both"
    assert set(card["deployed_targets"]) == {"sillytavern", "rphub"}
    assert push(second, "different", "Different world") != cid


def test_full_report_merges_previously_mapped_pair(client):
    tc, _ = client
    ids = {}
    for platform in ("sillytavern", "rphub"):
        result = tc.post("/api/cards/import", files={"files": ("card.json", _platform_card(platform))},
                         data={"platform_support": platform}).json()
        ids[platform] = result["results"][0]["card"]["id"]
        tc.patch(f"/api/cards/{ids[platform]}", json={"rating": 5 if platform == "rphub" else 0})
        response = tc.post("/api/sync/external/report", headers={"X-API-Key": "phase3-secret-key"},
                           json={"target_type": platform, "is_full_snapshot": platform == "rphub",
                                 "cards": [{"name": "Archivist", "remote_id": platform,
                                            "card_id": ids[platform]}]})
        assert response.status_code == 200
    assert tc.get("/api/cards").json()["total"] == 1
    card = tc.get("/api/cards?platform_support=both").json()["items"][0]
    assert card["id"] == ids["sillytavern"] and card["rating"] == 5
    assert set(card["deployed_targets"]) == set(ids)
    assert {t["name"] for t in card["tags"]} == set(ids)


def test_pull_and_push_deduplicate_by_md5_and_content_hash(client):
    tc, settings = client
    headers = {"X-API-Key": "phase3-secret-key"}

    # 1. Import a card with rich body content, then rename it locally in CardVault
    img = Image.new("RGB", (32, 32), color=(90, 40, 120))
    buf = BytesIO()
    img.save(buf, format="PNG")
    orig_data = {
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": {
            "name": "Celeste",
            "description": "A time-traveling archivist who guards forgotten star charts.",
            "personality": "Curious, calm, witty",
            "scenario": "Observatory above the clouds",
            "first_mes": "Welcome to the Star Archive. Which era are you searching for?",
            "tags": ["SciFi"],
        },
    }
    orig_png = embed_card_in_png(buf.getvalue(), orig_data)
    imp = tc.post(
        "/api/cards/import",
        files=[("files", ("celeste.png", orig_png, "image/png"))],
        data={"platform_support": "both"},
    ).json()
    celeste_id = imp["results"][0]["card"]["id"]

    # Rename local card in CardVault without changing description/first_mes
    tc.patch(f"/api/cards/{celeste_id}", json={"name": "塞莱斯特（汉化版）"})

    # 2. SillyTavern pushes exact same PNG file under a new remote_id -> deduplicated by file_md5!
    push_md5 = tc.post(
        "/api/sync/external/push-card",
        headers=headers,
        files={"file": ("celeste_st.png", orig_png, "image/png")},
        data={"target_type": "sillytavern", "remote_id": "celeste_st.png", "tags": "STTag"},
    )
    assert push_md5.status_code == 200
    assert push_md5.json()["imported"] is False
    assert push_md5.json()["deduplicated"] is True
    assert push_md5.json()["card_id"] == celeste_id
    assert tc.get("/api/cards").json()["total"] == 1

    # 3. SillyTavern pushes re-encoded PNG (different file_md5, different name/tags) -> deduplicated by body_hash!
    repacked_data = {
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": {**orig_data["data"], "name": "Celeste Alt", "tags": ["DifferentTag"]},
    }
    repacked_png = embed_card_in_png(buf.getvalue(), repacked_data)
    push_hash = tc.post(
        "/api/sync/external/push-card",
        headers=headers,
        files={"file": ("celeste_alt.png", repacked_png, "image/png")},
        data={"target_type": "sillytavern", "remote_id": "celeste_alt.png", "tags": "HashTag"},
    )
    assert push_hash.status_code == 200
    assert push_hash.json()["imported"] is False
    assert push_hash.json()["deduplicated"] is True
    assert push_hash.json()["card_id"] == celeste_id
    assert tc.get("/api/cards").json()["total"] == 1

    # 4. RP-Hub pull returns renamed card matching same PNG/body + 2 duplicate remote entries for a new card
    tc.put(
        "/api/sync/targets/rphub",
        json={"endpoint_url": "http://mock-rphub.local", "api_key": "rp-dedup-key"},
    )
    brand_new_data = {
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": {
            "name": "Orion",
            "description": "Deep sea navigator aboard a brass bathysphere.",
            "first_mes": "Depth gauge reads four thousand meters.",
            "tags": ["Steampunk"],
        },
    }

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/sync/list":
            return httpx.Response(
                200,
                json={
                    "ok": True,
                    "cards": [
                        {
                            "remote_id": "rp_celeste_md5",
                            "name": "Celeste From RPHub",
                            "tags": ["RPHubTag"],
                            "png_base64": base64.b64encode(orig_png).decode("ascii"),
                        },
                        {
                            "remote_id": "rp_orion_1",
                            "name": "Orion",
                            "tags": ["Steampunk"],
                            "card_data": brand_new_data,
                        },
                        {
                            "remote_id": "rp_orion_2",
                            "name": "Orion Copy",
                            "tags": ["Steampunk"],
                            "card_data": brand_new_data,
                        },
                    ],
                },
            )
        return httpx.Response(404)

    mock_client = httpx.Client(transport=httpx.MockTransport(handler))
    SessionFactory = get_session_factory()
    with SessionFactory() as db:
        res = pull_from_target(db, settings, "rphub", http_client=mock_client)
        assert res.matched_count == 2  # Celeste matched local + Orion copy 2 matched Orion copy 1
        assert res.imported_count == 1  # Only 1 Orion imported
    mock_client.close()

    assert tc.get("/api/cards").json()["total"] == 2

    # 5. Repeated SillyTavern pull queues at most one pending pull_all command
    p1 = tc.post("/api/sync/pull/sillytavern")
    p2 = tc.post("/api/sync/pull/sillytavern")
    assert p1.status_code == 200 and p2.status_code == 200
    assert p1.json()["queued_command_id"] == p2.json()["queued_command_id"]


def test_auto_sync_and_remote_deletion_reconciliation(client):
    tc, settings = client
    headers = {"X-API-Key": "phase3-secret-key"}

    # 1. Offline ST & unconfigured RP-Hub -> auto-sync does NOT leave stuck pending commands
    auto0 = tc.post("/api/sync/auto-sync")
    assert auto0.status_code == 200
    body0 = auto0.json()
    assert body0["sillytavern"]["queued_command_id"] is None
    ov0 = tc.get("/api/sync/overview").json()
    st_cfg0 = next(t for t in ov0["targets"] if t["type"] == "sillytavern")
    assert st_cfg0["pending_commands"] == 0

    # 2. Configure RP-Hub & simulate two remote cards, then remove one on RP-Hub
    tc.put(
        "/api/sync/targets/rphub",
        json={"endpoint_url": "http://mock-rphub.local", "api_key": "rp-auto-key"},
    )
    remote_cards: list[dict] = [
        {
            "remote_id": "rp_alpha",
            "name": "Alpha",
            "tags": ["Auto"],
            "card_data": {
                "spec": "chara_card_v2",
                "data": {"name": "Alpha", "description": "First card", "tags": ["Auto"]},
            },
        },
        {
            "remote_id": "rp_beta",
            "name": "Beta",
            "tags": ["Auto"],
            "card_data": {
                "spec": "chara_card_v2",
                "data": {"name": "Beta", "description": "Second card", "tags": ["Auto"]},
            },
        },
    ]
    fail_mode = {"down": False}

    def handler(request: httpx.Request) -> httpx.Response:
        if fail_mode["down"]:
            raise httpx.ConnectError("connection refused", request=request)
        if request.url.path == "/api/sync/list":
            return httpx.Response(200, json={"ok": True, "cards": remote_cards})
        return httpx.Response(404)

    mock_client = httpx.Client(transport=httpx.MockTransport(handler))
    SessionFactory = get_session_factory()

    # Bring ST online via heartbeat
    assert tc.get("/api/sync/external/ping?target=sillytavern", headers=headers).status_code == 200

    with SessionFactory() as db:
        res1 = auto_sync_targets(db, settings, http_client=mock_client)
        assert res1.rphub.imported_count == 2
        assert res1.sillytavern.queued_command_id is not None

    ov1 = tc.get("/api/sync/overview").json()
    assert len(ov1["rphub_cards"]) == 2

    # Remove Beta on RP-Hub -> next auto-sync cleans up RP-Hub mapping without deleting Vault card
    remote_cards = [remote_cards[0]]
    with SessionFactory() as db:
        res2 = auto_sync_targets(db, settings, http_client=mock_client)
        assert res2.rphub.matched_count == 1
        assert res2.rphub.removed_count == 1

    ov2 = tc.get("/api/sync/overview").json()
    assert len(ov2["rphub_cards"]) == 1
    assert ov2["rphub_cards"][0]["card"]["name"] == "Alpha"
    assert tc.get("/api/cards").json()["total"] == 2

    # Unreachable RP-Hub sets error status gracefully without throwing
    fail_mode["down"] = True
    with SessionFactory() as db:
        res_err = auto_sync_targets(db, settings, http_client=mock_client)
        assert res_err.rphub.message.startswith("拉取失败")
    mock_client.close()

    ov_err = tc.get("/api/sync/overview").json()
    rp_cfg = next(t for t in ov_err["targets"] if t["type"] == "rphub")
    assert rp_cfg["status"] == "error"

    # 3. ST full-snapshot report reconciles deleted ST cards while protecting pending deploys
    cards_in_vault = tc.get("/api/cards").json()["items"]
    alpha_id = next(c["id"] for c in cards_in_vault if c["name"] == "Alpha")
    beta_id = next(c["id"] for c in cards_in_vault if c["name"] == "Beta")

    # Push Alpha & Beta as synced in ST, plus queue a deploy for a third card Gamma
    gamma_png = _make_card_png("Gamma", ["Pending"])
    gamma_id = tc.post(
        "/api/cards/import",
        files=[("files", ("gamma.png", gamma_png, "image/png"))],
        data={"platform_support": "both"},
    ).json()["results"][0]["card"]["id"]
    tc.post("/api/sync/deploy", json={"target_type": "sillytavern", "card_ids": [gamma_id]})

    rep1 = tc.post(
        "/api/sync/external/report",
        headers=headers,
        json={
            "target_type": "sillytavern",
            "is_full_snapshot": True,
            "cards": [
                {"remote_id": "Alpha.png", "name": "Alpha", "card_id": alpha_id, "tags": []},
                {"remote_id": "Beta.png", "name": "Beta", "card_id": beta_id, "tags": []},
            ],
        },
    )
    assert rep1.status_code == 200
    assert len(tc.get("/api/sync/overview").json()["sillytavern_cards"]) == 3

    # Now Beta was removed locally in ST; full snapshot reports only Alpha -> Beta unmapped, Gamma pending kept
    rep2 = tc.post(
        "/api/sync/external/report",
        headers=headers,
        json={
            "target_type": "sillytavern",
            "is_full_snapshot": True,
            "cards": [
                {"remote_id": "Alpha.png", "name": "Alpha", "card_id": alpha_id, "tags": []},
            ],
        },
    )
    assert rep2.status_code == 200
    st_after = tc.get("/api/sync/overview").json()["sillytavern_cards"]
    st_names = {item["card"]["name"] for item in st_after}
    assert st_names == {"Alpha", "Gamma"}
    assert tc.get("/api/cards").json()["total"] == 3


def test_partial_pull_preserves_other_mappings(client):
    tc, settings = client
    tc.put("/api/sync/targets/rphub", json={"endpoint_url": "http://rp.test", "api_key": "test"})

    def handler(request):
        ids = request.url.params.get_list("id")
        return httpx.Response(200, json={
            "partial": bool(ids),
            "cards": [{"remote_id": key, "name": key, "card_data": {"name": key}}
                      for key in ids or ["first"]]
        })

    with httpx.Client(transport=httpx.MockTransport(handler)) as remote, get_session_factory()() as db:
        assert pull_from_target(db, settings, "rphub", http_client=remote).imported_count == 1
        result = pull_from_target(db, settings, "rphub", http_client=remote, remote_ids=["new"])
        assert result.imported_count == 1 and result.removed_count == 0
    cards = tc.get("/api/cards").json()["items"]
    assert len(cards) == 2 and all("rphub" in card["deployed_targets"] for card in cards)


def test_inventory_hydrates_only_new_cards_and_preserves_cache_on_error(client):
    tc, settings = client
    tc.put("/api/sync/targets/rphub", json={"endpoint_url": "http://rp.test", "api_key": "test"})
    names = {"a": "Alpha", "b": "Beta"}
    fetched = []

    def handler(request):
        if request.url.params.get("inventory") == "1":
            return httpx.Response(200, json={"inventory": True, "cards": [
                {"remote_id": rid, "name": name} for rid, name in names.items()
            ]})
        ids = request.url.params.get_list("id")
        fetched.extend(ids)
        return httpx.Response(200, json={"partial": True, "cards": [
            {"remote_id": rid, "name": names[rid], "card_data": {"name": names[rid]}} for rid in ids
        ]})

    with httpx.Client(transport=httpx.MockTransport(handler)) as remote, get_session_factory()() as db:
        auto_sync_targets(db, settings, http_client=remote)
        del names["b"]
        names["a"] = "Renamed"
        names["c"] = "Gamma"
        result = auto_sync_targets(db, settings, http_client=remote)
        assert result.rphub.removed_count == result.rphub.imported_count == 1
        assert fetched == ["a", "b", "c"]
    with httpx.Client(transport=httpx.MockTransport(
        lambda _: httpx.Response(200, json={"ok": False, "cards": []})
    )) as remote, get_session_factory()() as db:
        auto_sync_targets(db, settings, http_client=remote)
    overview = tc.get("/api/sync/overview").json()
    assert {item["card"]["name"] for item in overview["rphub_cards"]} == {"Renamed", "Gamma"}
    assert {item["name"] for item in tc.get("/api/cards").json()["items"]} == {"Alpha", "Beta", "Gamma"}
    rp = next(t for t in overview["targets"] if t["type"] == "rphub")
    assert rp["inventory_at"] and rp["status"] == "error"


def test_batched_full_sync_stages_before_import_and_refreshes_metadata(client):
    tc, settings = client
    tc.put("/api/sync/targets/rphub", json={"endpoint_url": "http://rp.test", "api_key": "test"})
    names = {str(i): f"Card {i}" for i in range(8)}
    batches = []
    fail_last = True

    def handler(request):
        if request.url.params.get("inventory") == "1":
            return httpx.Response(200, json={"inventory": True, "cards": [
                {"remote_id": rid, "name": name} for rid, name in names.items()
            ]})
        ids = request.url.params.get_list("id")
        batches.append(ids)
        if fail_last and "7" in ids:
            return httpx.Response(200, json={"partial": True, "cards": []})
        return httpx.Response(200, json={"partial": True, "cards": [
            {"remote_id": rid, "name": names[rid], "tags": [names[rid]],
             "card_data": {"name": names[rid], "description": rid * 140000}}
            for rid in reversed(ids)
        ]})

    with httpx.Client(transport=httpx.MockTransport(handler)) as remote, get_session_factory()() as db:
        pull_from_target(db, settings, "rphub", http_client=remote)
        assert tc.get("/api/cards").json()["total"] == 0
        assert [len(batch) for batch in batches] == [6, 2]
        fail_last = False
        assert pull_from_target(db, settings, "rphub", http_client=remote).imported_count == 8
        names["0"] = "NewTag"
        del names["1"]
        fail_last = True
        pull_from_target(db, settings, "rphub", http_client=remote)
        assert len(tc.get("/api/sync/overview").json()["rphub_cards"]) == 8
        fail_last = False
        result = pull_from_target(db, settings, "rphub", http_client=remote)
        assert result.matched_count == 7 and result.removed_count == 1
    cards = tc.get("/api/cards").json()["items"]
    card = next(c for c in cards if c["name"] == "Card 0")
    assert "NewTag" in {t["name"] for t in card["tags"]}


def test_batched_deploy_preserves_result_order(client):
    tc, settings = client
    tc.put("/api/sync/targets/rphub", json={"endpoint_url": "http://rp.test", "api_key": "test"})
    ids = [item["card"]["id"] for item in tc.post("/api/cards/import", files=[
        ("files", (f"{i}.png", _make_card_png(f"Batch {i}", []), "image/png")) for i in range(6)
    ]).json()["results"]]

    def handler(request):
        cid = json.loads(request.content)["card_id"]
        return httpx.Response(500 if cid == ids[4] else 200, json={"remote_id": cid})

    with httpx.Client(transport=httpx.MockTransport(handler)) as remote, get_session_factory()() as db:
        result = deploy_cards_to_target(db, settings, "rphub", ids, http_client=remote)
    assert [item.card_id for item in result.results] == ids
    assert result.deployed_count == 5 and result.failed_count == 1
    assert not result.results[4].success


def test_st_failed_deploy_and_unconfirmed_remove(client):
    tc, _ = client
    headers = {"X-API-Key": "phase3-secret-key"}
    card_id = tc.post("/api/cards/import", files={
        "files": ("x.png", _make_card_png("New", []), "image/png")
    }).json()["results"][0]["card"]["id"]
    payload = {"target_type": "sillytavern", "card_ids": [card_id]}

    def ack(status):
        cmd = tc.get("/api/sync/external/commands?target=sillytavern", headers=headers).json()[0]
        tc.post(f"/api/sync/external/commands/{cmd['id']}/ack", headers=headers,
                json={"status": status, "remote_id": "New.png"}).raise_for_status()

    tc.post("/api/sync/deploy", json=payload).raise_for_status()
    ack("failed")
    assert not tc.get("/api/sync/overview").json()["sillytavern_cards"]
    tc.post("/api/sync/deploy", json=payload).raise_for_status()
    ack("completed")
    tc.post("/api/sync/remove", json=payload).raise_for_status()
    assert len(tc.get("/api/sync/overview").json()["sillytavern_cards"]) == 1
    ack("completed")
    assert not tc.get("/api/sync/overview").json()["sillytavern_cards"]
