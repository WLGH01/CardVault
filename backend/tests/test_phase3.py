from __future__ import annotations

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
