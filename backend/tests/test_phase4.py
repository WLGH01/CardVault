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
from app.schemas import AIAssistRequest, AIModelsFetchRequest
from app.services.ai_service import (
    check_ai_connection,
    fetch_models_for_request,
    run_ai_assist,
)
from app.services.png_card import embed_card_in_png


def _make_card_png(name: str, tags: list[str]) -> bytes:
    img = Image.new("RGB", (32, 32), color=(60, 40, 120))
    buf = BytesIO()
    img.save(buf, format="PNG")
    payload = {
        "spec": "chara_card_v2",
        "spec_version": "2.0",
        "data": {
            "name": name,
            "description": "Original plain description.",
            "personality": "Quiet",
            "scenario": "Ruined temple",
            "first_mes": "Hello traveler.",
            "tags": tags,
            "character_book": {"name": "World", "entries": []},
            "extensions": {
                "regex_scripts": [],
                "preserve_me": {"keep": 42},
            },
        },
    }
    return embed_card_in_png(buf.getvalue(), payload)


@pytest.fixture()
def client(tmp_path: Path):
    settings = Settings(
        data_dir=tmp_path / "data",
        static_dir=tmp_path / "no_static",
        api_key="phase4-key",
    )
    app = create_app(settings)
    with TestClient(app) as tc:
        yield tc, settings


def test_ai_config_crud_masking_and_default_prompts(client):
    tc, _ = client
    configs = tc.get("/api/ai/configs").json()
    assert len(configs) == 2
    assert any(c["provider"] == "openai_compat" and c["is_default"] for c in configs)
    assert any(c["provider"] == "google_acp" for c in configs)
    assert len(configs[0]["global_prompts"]) == 3

    # Update API key and verify masking (never leaks plaintext secret)
    openai_id = next(c["id"] for c in configs if c["provider"] == "openai_compat")
    upd = tc.put(
        f"/api/ai/configs/{openai_id}",
        json={"api_key": "sk-super-secret-12345678", "model": "gpt-4o"},
    ).json()
    assert upd["has_api_key"] is True
    assert "sk-super-secret-12345678" not in json.dumps(upd)
    assert upd["api_key_preview"].endswith("5678")

    # Create custom config as new default, then delete it and ensure fallback default
    created = tc.post(
        "/api/ai/configs",
        json={
            "name": "Custom OpenAI",
            "provider": "openai_compat",
            "base_url": "https://custom.example.com/v1",
            "api_key": "sk-custom",
            "model": "deepseek-chat",
            "is_default": True,
        },
    )
    assert created.status_code == 201
    custom_id = created.json()["id"]
    assert tc.delete(f"/api/ai/configs/{custom_id}").status_code == 200
    after = tc.get("/api/ai/configs").json()
    assert any(c["is_default"] for c in after)


def test_openai_and_google_acp_assist_diff_and_auto_snapshot_apply(client):
    tc, _ = client
    imp = tc.post(
        "/api/cards/import",
        files=[("files", ("elena.png", _make_card_png("Elena", ["Fantasy"]), "image/png"))],
        data={"platform_support": "both"},
    ).json()
    card_id = imp["results"][0]["card"]["id"]

    configs = tc.get("/api/ai/configs").json()
    openai_id = next(c["id"] for c in configs if c["provider"] == "openai_compat")
    acp_id = next(c["id"] for c in configs if c["provider"] == "google_acp")

    # Configure custom Global Prompt + API key on OpenAI config
    tc.put(
        f"/api/ai/configs/{openai_id}",
        json={
            "base_url": "https://mock-openai.local/v1",
            "api_key": "sk-mock-key",
            "model": "gpt-4o",
            "global_prompts": [
                {
                    "id": "gp_custom",
                    "name": "文风要求",
                    "scope": "all",
                    "content": "使用富有电影画面感的中文叙事。",
                    "enabled": True,
                }
            ],
        },
    )
    tc.put(
        f"/api/ai/configs/{acp_id}",
        json={
            "base_url": "http://mock-acp.local/v1/acp",
            "api_key": "acp-token",
            "model": "gemini-2.5-pro",
        },
    )

    captured_system_prompts: list[str] = []

    def openai_handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("Authorization") == "Bearer sk-mock-key"
        if request.url.path == "/v1/models":
            return httpx.Response(200, json={"data": [{"id": "gpt-4o"}, {"id": "gpt-4o-mini"}]})
        if request.url.path == "/v1/chat/completions":
            body = json.loads(request.content.decode("utf-8"))
            captured_system_prompts.append(body["messages"][0]["content"])
            llm_json = {
                "summary": "润色描述并扩写一条世界书与正则规则",
                "proposed_changes": {
                    "description": "Elena is an exiled starlight mage guarding the ancient spire.",
                    "tags": ["Fantasy", "Starlight"],
                    "character_book": {
                        "name": "World",
                        "entries": [
                            {
                                "id": 1,
                                "keys": ["spire"],
                                "comment": "Ancient Spire",
                                "content": "Built before the fall of the First Star.",
                                "enabled": True,
                            }
                        ],
                    },
                    "regex_scripts": [
                        {
                            "id": "r_thought",
                            "scriptName": "Hide Thought",
                            "findRegex": "/<thought>[\\s\\S]*?<\\/thought>/g",
                            "replaceString": "",
                            "placement": [2],
                            "disabled": False,
                        }
                    ],
                },
            }
            content_text = f"<think>Planning...</think>\n```json\n{json.dumps(llm_json)}\n```"
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": content_text}}]},
            )
        return httpx.Response(404)

    def acp_handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("X-API-Key") == "acp-token"
        if request.url.path == "/v1/acp/status":
            return httpx.Response(200, json={"ok": True, "loggedIn": True})
        if request.url.path == "/v1/acp/models":
            return httpx.Response(200, json={"models": ["gemini-2.5-pro", "gemini-2.5-flash"]})
        if request.url.path == "/v1/acp/chat":
            return httpx.Response(
                200,
                json={
                    "content": json.dumps(
                        {
                            "summary": "ACP 润色开场白",
                            "proposed_changes": {
                                "first_mes": "The lantern flickers as Elena steps out of the mist."
                            },
                        }
                    )
                },
            )
        return httpx.Response(404)

    SessionFactory = get_session_factory()
    with SessionFactory() as db:
        with httpx.Client(transport=httpx.MockTransport(openai_handler)) as oai_client:
            models_res = fetch_models_for_request(
                db, AIModelsFetchRequest(config_id=openai_id), http_client=oai_client
            )
            assert models_res.models == ["gpt-4o", "gpt-4o-mini"]

            test_oai = check_ai_connection(db, openai_id, http_client=oai_client)
            assert test_oai is not None and test_oai.reachable is True

            assist_res = run_ai_assist(
                db,
                AIAssistRequest(
                    card_id=card_id,
                    config_id=openai_id,
                    scope="all",
                    instruction="全面升级设定并添加一条正则和世界书",
                ),
                http_client=oai_client,
            )
            assert assist_res.applied_prompts == ["文风要求"]
            assert "使用富有电影画面感的中文叙事" in captured_system_prompts[0]
            assert len(assist_res.diffs) == 4
            desc_diff = next(d for d in assist_res.diffs if d.field == "description")
            assert "-Original plain description." in desc_diff.unified_diff
            assert "+Elena is an exiled starlight mage" in desc_diff.unified_diff

        with httpx.Client(transport=httpx.MockTransport(acp_handler)) as acp_client:
            acp_test = check_ai_connection(db, acp_id, http_client=acp_client)
            assert acp_test is not None and acp_test.reachable is True
            acp_models = fetch_models_for_request(
                db, AIModelsFetchRequest(config_id=acp_id), http_client=acp_client
            )
            assert "gemini-2.5-pro" in acp_models.models
            acp_assist = run_ai_assist(
                db,
                AIAssistRequest(
                    card_id=card_id,
                    config_id=acp_id,
                    scope="overview",
                    instruction="重写开场白",
                ),
                http_client=acp_client,
            )
            assert acp_assist.provider == "google_acp"
            assert acp_assist.diffs[0].field == "first_mes"

    # Assist must NOT mutate card before user confirms
    assert tc.get(f"/api/cards/{card_id}").json()["description"] == "Original plain description."

    # Apply AI changes -> auto-creates pre-AI snapshot (v2) then writes new content
    apply_res = tc.post(
        "/api/ai/apply",
        json={
            "card_id": card_id,
            "proposed_changes": assist_res.proposed_changes,
            "summary": assist_res.summary,
        },
    )
    assert apply_res.status_code == 200
    applied = apply_res.json()
    assert applied["auto_backup_version"]["version_number"] == 2
    assert "AI 修改前自动快照" in applied["auto_backup_version"]["note"]
    assert applied["card"]["lorebook_count"] == 1
    assert applied["card"]["regex_count"] == 1
    assert applied["card"]["card_data"]["data"]["extensions"]["preserve_me"] == {"keep": 42}

    # Roll back to auto-backup snapshot v2 -> restores original description cleanly
    rollback = tc.post(
        f"/api/cards/{card_id}/versions/{applied['auto_backup_version']['id']}/restore"
    )
    assert rollback.status_code == 200
    assert rollback.json()["card"]["description"] == "Original plain description."
    assert rollback.json()["card"]["lorebook_count"] == 0
