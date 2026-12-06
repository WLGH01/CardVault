from __future__ import annotations

import copy
import difflib
import json
import re
import shutil
import subprocess
import uuid
from datetime import datetime, timezone
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import AIConfig, Card
from app.schemas import (
    AIApplyRequest,
    AIApplyResponse,
    AIAssistRequest,
    AIAssistResponse,
    AIConfigCreate,
    AIConfigItem,
    AIConfigUpdate,
    AIDiffItem,
    AIModelsFetchRequest,
    AIModelsResponse,
    AIProviderType,
    AIScope,
    AITestResponse,
    CardContentUpdate,
    GlobalPromptItem,
)
from app.services.card_service import _load_card_with_relations, save_card_content
from app.services.version_service import _version_to_item, create_version_snapshot


class AIEditError(ValueError):
    """Raised when AI provider communication or response parsing fails."""


DEFAULT_GLOBAL_PROMPTS: list[dict[str, Any]] = [
    {
        "id": "gp_default_overview",
        "name": "默认改卡规范",
        "scope": "overview",
        "content": (
            "保持角色核心人设、语气与世界观一致；保留 SillyTavern 占位符（如 {{char}} 与 {{user}}），"
            "仅修改用户指令要求调整的字段，避免无故删减关键设定。"
        ),
        "enabled": True,
    },
    {
        "id": "gp_lorebook_expand",
        "name": "世界书扩写规范",
        "scope": "lorebook",
        "content": (
            "扩写或新增世界书条目时，保持结构化 character_book.entries 格式，为每个条目配置精准的 "
            "keys 关键词、合理的 insertion_order 与清晰精炼的设定正文。"
        ),
        "enabled": True,
    },
    {
        "id": "gp_regex_gen",
        "name": "正则脚本生成规范",
        "scope": "regex",
        "content": (
            "生成或修改正则脚本时，严格遵循 SillyTavern regex_scripts 数组结构（id, scriptName, "
            "findRegex, replaceString, placement, disabled, markdownOnly, promptOnly），"
            "确保 findRegex 为合法的 JavaScript/PCRE 正则语法。"
        ),
        "enabled": True,
    },
]

FIELD_LABELS: dict[str, str] = {
    "name": "角色名称",
    "description": "角色描述 (Description)",
    "personality": "性格 (Personality)",
    "scenario": "场景 (Scenario)",
    "first_mes": "主开场白 (First Message)",
    "alternate_greetings": "备用开场白 (Alternate Greetings)",
    "mes_example": "对话示例 (Message Example)",
    "creator": "作者",
    "character_version": "卡片版本号",
    "creator_notes": "作者备注",
    "system_prompt": "系统提示词 (System Prompt)",
    "post_history_instructions": "历史后指令 (Post History Instructions)",
    "tags": "标签列表",
    "character_book": "内嵌世界书 (Character Book)",
    "regex_scripts": "正则脚本 (Regex Scripts)",
}

SCOPE_ALLOWED_FIELDS: dict[AIScope, set[str]] = {
    "overview": {
        "name",
        "description",
        "personality",
        "scenario",
        "first_mes",
        "alternate_greetings",
        "mes_example",
        "creator_notes",
        "system_prompt",
        "post_history_instructions",
        "tags",
    },
    "lorebook": {"character_book"},
    "regex": {"regex_scripts"},
    "all": set(FIELD_LABELS.keys()),
}


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _mask_key(key: str) -> str:
    if not key:
        return ""
    if len(key) <= 6:
        return "*" * len(key)
    return f"{key[:4]}••••{key[-4:]}"


def _config_to_item(cfg: AIConfig) -> AIConfigItem:
    prompts = [GlobalPromptItem.model_validate(p) for p in (cfg.global_prompts or [])]
    return AIConfigItem(
        id=cfg.id,
        name=cfg.name,
        provider=cfg.provider,  # type: ignore[arg-type]
        base_url=cfg.base_url,
        has_api_key=bool(cfg.api_key),
        api_key_preview=_mask_key(cfg.api_key),
        model=cfg.model,
        global_prompts=prompts,
        is_default=cfg.is_default,
        created_at=cfg.created_at,
        updated_at=cfg.updated_at,
    )


def ensure_default_ai_configs(db: Session) -> list[AIConfig]:
    existing = db.execute(select(AIConfig).order_by(AIConfig.created_at.asc())).scalars().all()
    if existing:
        return list(existing)

    now = _utcnow()
    openai_cfg = AIConfig(
        id=str(uuid.uuid4()),
        name="OpenAI 兼容接口（默认）",
        provider="openai_compat",
        base_url="https://api.openai.com/v1",
        api_key="",
        model="gpt-4o-mini",
        global_prompts=copy.deepcopy(DEFAULT_GLOBAL_PROMPTS),
        is_default=True,
        created_at=now,
        updated_at=now,
    )
    acp_cfg = AIConfig(
        id=str(uuid.uuid4()),
        name="Google Antigravity ACP",
        provider="google_acp",
        base_url="",
        api_key="",
        model="gemini-2.5-pro",
        global_prompts=copy.deepcopy(DEFAULT_GLOBAL_PROMPTS),
        is_default=False,
        created_at=now,
        updated_at=now,
    )
    db.add_all([openai_cfg, acp_cfg])
    db.commit()
    db.refresh(openai_cfg)
    db.refresh(acp_cfg)
    return [openai_cfg, acp_cfg]


def list_ai_configs(db: Session) -> list[AIConfigItem]:
    configs = ensure_default_ai_configs(db)
    return [_config_to_item(c) for c in configs]


def create_ai_config(db: Session, payload: AIConfigCreate) -> AIConfigItem:
    ensure_default_ai_configs(db)
    now = _utcnow()
    if payload.is_default:
        for cfg in db.execute(select(AIConfig)).scalars().all():
            cfg.is_default = False

    prompts = (
        [p.model_dump() for p in payload.global_prompts]
        if payload.global_prompts is not None
        else copy.deepcopy(DEFAULT_GLOBAL_PROMPTS)
    )
    cfg = AIConfig(
        id=str(uuid.uuid4()),
        name=payload.name.strip(),
        provider=payload.provider,
        base_url=payload.base_url.strip().rstrip("/"),
        api_key=payload.api_key.strip(),
        model=payload.model.strip(),
        global_prompts=prompts,
        is_default=payload.is_default,
        created_at=now,
        updated_at=now,
    )
    db.add(cfg)
    db.commit()
    db.refresh(cfg)
    return _config_to_item(cfg)


def update_ai_config(
    db: Session,
    config_id: str,
    payload: AIConfigUpdate,
) -> AIConfigItem | None:
    cfg = db.get(AIConfig, config_id)
    if cfg is None:
        return None
    if payload.is_default is True:
        for other in db.execute(select(AIConfig)).scalars().all():
            other.is_default = other.id == config_id
    elif payload.is_default is False:
        cfg.is_default = False

    if payload.name is not None:
        cfg.name = payload.name.strip()
    if payload.provider is not None:
        cfg.provider = payload.provider
    if payload.base_url is not None:
        cfg.base_url = payload.base_url.strip().rstrip("/")
    if payload.api_key is not None and payload.api_key.strip():
        cfg.api_key = payload.api_key.strip()
    if payload.model is not None:
        cfg.model = payload.model.strip()
    if payload.global_prompts is not None:
        cfg.global_prompts = [p.model_dump() for p in payload.global_prompts]
    cfg.updated_at = _utcnow()
    db.commit()
    db.refresh(cfg)
    return _config_to_item(cfg)


def delete_ai_config(db: Session, config_id: str) -> bool:
    cfg = db.get(AIConfig, config_id)
    if cfg is None:
        return False
    was_default = cfg.is_default
    db.delete(cfg)
    db.flush()
    if was_default:
        next_cfg = db.execute(select(AIConfig).order_by(AIConfig.created_at.asc())).scalars().first()
        if next_cfg is not None:
            next_cfg.is_default = True
    db.commit()
    return True


# --- Provider Adapters ---


def _openai_headers(api_key: str) -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    if api_key.strip():
        headers["Authorization"] = f"Bearer {api_key.strip()}"
    return headers


def _acp_headers(api_key: str) -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    if api_key.strip():
        headers["Authorization"] = f"Bearer {api_key.strip()}"
        headers["X-API-Key"] = api_key.strip()
    return headers


def _fetch_models_from_provider(
    provider: AIProviderType,
    base_url: str,
    api_key: str,
    *,
    http_client: httpx.Client | None = None,
) -> AIModelsResponse:
    cleaned_url = base_url.strip().rstrip("/")
    if provider == "openai_compat":
        if not cleaned_url:
            raise AIEditError("请先配置 OpenAI 兼容 API Base URL")
        client = http_client if http_client is not None else httpx.Client(timeout=15.0)
        close_it = http_client is None
        try:
            resp = client.get(f"{cleaned_url}/models", headers=_openai_headers(api_key))
            if resp.status_code >= 400:
                raise AIEditError(f"拉取模型失败 (HTTP {resp.status_code}): {resp.text[:200]}")
            data = resp.json()
            raw_list = data.get("data") if isinstance(data, dict) else []
            models = sorted(
                {
                    str(item["id"])
                    for item in (raw_list or [])
                    if isinstance(item, dict) and item.get("id")
                }
            )
            return AIModelsResponse(models=models, source="openai_compat")
        except httpx.HTTPError as exc:
            raise AIEditError(f"连接 OpenAI 接口失败: {exc}") from exc
        finally:
            if close_it:
                client.close()

    # Google ACP provider
    if cleaned_url.startswith("http://") or cleaned_url.startswith("https://"):
        client = http_client if http_client is not None else httpx.Client(timeout=15.0)
        close_it = http_client is None
        try:
            resp = client.get(f"{cleaned_url}/models", headers=_acp_headers(api_key))
            if resp.status_code >= 400:
                raise AIEditError(f"拉取 ACP 模型失败 (HTTP {resp.status_code}): {resp.text[:200]}")
            data = resp.json()
            raw_list = data.get("models") or data.get("data") or []
            models = []
            for item in raw_list:
                if isinstance(item, str):
                    models.append(item)
                elif isinstance(item, dict) and (item.get("id") or item.get("modelId") or item.get("name")):
                    models.append(str(item.get("id") or item.get("modelId") or item.get("name")))
            return AIModelsResponse(models=sorted(set(models)), source="google_acp_bridge")
        except httpx.HTTPError as exc:
            raise AIEditError(f"连接 Google ACP Bridge 失败: {exc}") from exc
        finally:
            if close_it:
                client.close()

    return AIModelsResponse(
        models=["gemini-2.5-pro", "gemini-2.5-flash", "gemini-3-pro-preview"],
        source="google_acp_defaults",
    )


def fetch_models_for_request(
    db: Session,
    payload: AIModelsFetchRequest,
    *,
    http_client: httpx.Client | None = None,
) -> AIModelsResponse:
    provider: AIProviderType = payload.provider or "openai_compat"
    base_url = payload.base_url or ""
    api_key = payload.api_key or ""

    if payload.config_id:
        cfg = db.get(AIConfig, payload.config_id)
        if cfg is not None:
            provider = payload.provider or cfg.provider  # type: ignore[assignment]
            if payload.base_url is None:
                base_url = cfg.base_url
            if not api_key:
                api_key = cfg.api_key

    return _fetch_models_from_provider(provider, base_url, api_key, http_client=http_client)


def check_ai_connection(
    db: Session,
    config_id: str,
    *,
    http_client: httpx.Client | None = None,
) -> AITestResponse | None:
    cfg = db.get(AIConfig, config_id)
    if cfg is None:
        return None

    if cfg.provider == "openai_compat":
        try:
            res = _fetch_models_from_provider(
                "openai_compat",
                cfg.base_url,
                cfg.api_key,
                http_client=http_client,
            )
            return AITestResponse(
                reachable=True,
                provider=cfg.provider,
                message=f"连接成功，检测到 {len(res.models)} 个可用模型",
                models_count=len(res.models),
            )
        except AIEditError as exc:
            return AITestResponse(reachable=False, provider=cfg.provider, message=str(exc))

    # Google ACP
    cleaned_url = cfg.base_url.strip().rstrip("/")
    if cleaned_url.startswith("http://") or cleaned_url.startswith("https://"):
        client = http_client if http_client is not None else httpx.Client(timeout=10.0)
        close_it = http_client is None
        try:
            resp = client.get(f"{cleaned_url}/status", headers=_acp_headers(cfg.api_key))
            if resp.status_code == 404:
                resp = client.get(f"{cleaned_url}/models", headers=_acp_headers(cfg.api_key))
            if resp.status_code >= 400:
                return AITestResponse(
                    reachable=False,
                    provider=cfg.provider,
                    message=f"Google ACP Bridge 返回 HTTP {resp.status_code}",
                )
            return AITestResponse(
                reachable=True,
                provider=cfg.provider,
                message="Google ACP Bridge 连接正常",
            )
        except httpx.HTTPError as exc:
            return AITestResponse(
                reachable=False,
                provider=cfg.provider,
                message=f"连接 Google ACP Bridge 失败: {exc}",
            )
        finally:
            if close_it:
                client.close()

    agy_bin = shutil.which("agy")
    if agy_bin:
        return AITestResponse(
            reachable=True,
            provider=cfg.provider,
            message=f"已检测到本机 Google Antigravity CLI ({agy_bin})",
        )
    return AITestResponse(
        reachable=False,
        provider=cfg.provider,
        message="未检测到本机 agy CLI；可安装官方 agy CLI，或在 Base URL 填入 Google ACP Bridge 地址（如 http://192.168.1.50:8791/v1/acp）",
    )


def _complete_via_stdio_acp(model: str, system_prompt: str, user_prompt: str) -> str:
    agy_bin = shutil.which("agy")
    if not agy_bin:
        raise AIEditError(
            "当前环境未安装官方 `agy` CLI 且未配置 Google ACP Bridge 地址。请在 AI 设置页填入 ACP Bridge URL 或改用 OpenAI 兼容 API。"
        )
    proc = subprocess.Popen(
        [agy_bin, "acp", "--stdio", "--agent", "acp-text-agent", "--disable-telemetry"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )
    assert proc.stdin is not None and proc.stdout is not None
    try:
        def send_rpc(req_id: int, method: str, params: dict[str, Any]) -> None:
            line = json.dumps({"jsonrpc": "2.0", "id": req_id, "method": method, "params": params})
            proc.stdin.write(line + "\n")
            proc.stdin.flush()

        def read_until(target_id: int) -> dict[str, Any]:
            chunks: list[str] = []
            while True:
                raw_line = proc.stdout.readline()
                if not raw_line:
                    raise AIEditError("ACP stdio 进程意外提前退出")
                try:
                    msg = json.loads(raw_line)
                except json.JSONDecodeError:
                    continue
                if msg.get("method") == "session/request_permission" and msg.get("id") is not None:
                    cancel = json.dumps(
                        {
                            "jsonrpc": "2.0",
                            "id": msg["id"],
                            "result": {"outcome": {"outcome": "cancelled"}},
                        }
                    )
                    proc.stdin.write(cancel + "\n")
                    proc.stdin.flush()
                    continue
                if msg.get("method") == "session/update":
                    update = (msg.get("params") or {}).get("update") or {}
                    if update.get("sessionUpdate") == "agent_message_chunk":
                        content = update.get("content") or {}
                        if isinstance(content, dict) and content.get("text"):
                            chunks.append(str(content["text"]))
                if msg.get("id") == target_id:
                    if msg.get("error"):
                        raise AIEditError(f"ACP RPC 错误: {msg['error']}")
                    res = msg.get("result") or {}
                    if chunks:
                        res["_collected_text"] = "".join(chunks)
                    return res

        send_rpc(1, "initialize", {"protocolVersion": 1, "clientInfo": {"name": "CardVault", "version": "1.0"}})
        read_until(1)
        send_rpc(2, "session/new", {"cwd": ".", "mcpServers": [], "model": model or None})
        sess_res = read_until(2)
        session_id = sess_res.get("sessionId") or ""
        prompt_text = f"[System Instructions]\n{system_prompt}\n\n[User Request]\n{user_prompt}"
        send_rpc(3, "session/prompt", {"sessionId": session_id, "prompt": [{"type": "text", "text": prompt_text}]})
        prompt_res = read_until(3)
        return str(prompt_res.get("_collected_text") or "")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            proc.kill()


def _complete_with_provider(
    cfg: AIConfig,
    system_prompt: str,
    user_prompt: str,
    *,
    http_client: httpx.Client | None = None,
) -> str:
    if cfg.provider == "openai_compat":
        base = cfg.base_url.strip().rstrip("/")
        if not base:
            raise AIEditError("OpenAI 兼容 API Base URL 不能为空")
        client = http_client if http_client is not None else httpx.Client(timeout=90.0)
        close_it = http_client is None
        try:
            resp = client.post(
                f"{base}/chat/completions",
                headers=_openai_headers(cfg.api_key),
                json={
                    "model": cfg.model or "gpt-4o-mini",
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                    "temperature": 0.7,
                },
            )
            if resp.status_code >= 400:
                raise AIEditError(f"AI 请求失败 (HTTP {resp.status_code}): {resp.text[:300]}")
            data = resp.json()
            choices = data.get("choices") or []
            if not choices:
                raise AIEditError("AI 返回结果中缺少 choices")
            msg = choices[0].get("message") or {}
            content = msg.get("content")
            if not content:
                raise AIEditError("AI 返回空内容")
            return str(content)
        except httpx.HTTPError as exc:
            raise AIEditError(f"请求 OpenAI 兼容接口失败: {exc}") from exc
        finally:
            if close_it:
                client.close()

    # Google ACP provider
    base = cfg.base_url.strip().rstrip("/")
    if base.startswith("http://") or base.startswith("https://"):
        client = http_client if http_client is not None else httpx.Client(timeout=90.0)
        close_it = http_client is None
        try:
            payload = {
                "model": cfg.model or "gemini-2.5-pro",
                "system_prompt": system_prompt,
                "prompt": user_prompt,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
            }
            resp = client.post(f"{base}/chat", headers=_acp_headers(cfg.api_key), json=payload)
            if resp.status_code == 404:
                resp = client.post(f"{base}/prompt", headers=_acp_headers(cfg.api_key), json=payload)
            if resp.status_code >= 400:
                raise AIEditError(f"Google ACP Bridge 错误 (HTTP {resp.status_code}): {resp.text[:300]}")
            data = resp.json()
            if isinstance(data, dict):
                if data.get("content"):
                    return str(data["content"])
                if data.get("text"):
                    return str(data["text"])
                if data.get("reply"):
                    return str(data["reply"])
                choices = data.get("choices") or []
                if choices and isinstance(choices[0], dict):
                    return str((choices[0].get("message") or {}).get("content") or "")
            raise AIEditError("无法从 Google ACP Bridge 响应中提取文本内容")
        except httpx.HTTPError as exc:
            raise AIEditError(f"请求 Google ACP Bridge 失败: {exc}") from exc
        finally:
            if close_it:
                client.close()

    return _complete_via_stdio_acp(cfg.model, system_prompt, user_prompt)


# --- JSON Extraction & Diff Engine ---


def extract_json_from_llm_output(text: str) -> dict[str, Any]:
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", text, flags=re.IGNORECASE).strip()
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, flags=re.IGNORECASE)
    if fence_match:
        candidate = fence_match.group(1).strip()
    else:
        first_brace = cleaned.find("{")
        last_brace = cleaned.rfind("}")
        if first_brace < 0 or last_brace <= first_brace:
            raise AIEditError("AI 输出中未找到有效的 JSON 对象")
        candidate = cleaned[first_brace : last_brace + 1]
    try:
        parsed = json.loads(candidate)
    except json.JSONDecodeError as exc:
        raise AIEditError(f"解析 AI 返回 JSON 失败: {exc}") from exc
    if not isinstance(parsed, dict):
        raise AIEditError("AI 返回 JSON 根节点必须为对象")
    return parsed


def build_card_snapshot_for_scope(
    card: Card,
    scope: AIScope,
    current_draft: dict[str, Any] | None = None,
) -> dict[str, Any]:
    card_data = card.card_data or {}
    inner = card_data.get("data") if isinstance(card_data.get("data"), dict) else card_data
    ext = inner.get("extensions") if isinstance(inner.get("extensions"), dict) else {}
    current_tags = [ct.tag.name for ct in card.card_tags if ct.tag is not None]

    base_map: dict[str, Any] = {
        "name": str(inner.get("name") or card.name),
        "description": str(inner.get("description") or card.description),
        "personality": str(inner.get("personality") or ""),
        "scenario": str(inner.get("scenario") or ""),
        "first_mes": str(inner.get("first_mes") or ""),
        "alternate_greetings": list(inner.get("alternate_greetings") or []),
        "mes_example": str(inner.get("mes_example") or ""),
        "creator": str(inner.get("creator") or card.creator),
        "character_version": str(inner.get("character_version") or ""),
        "creator_notes": str(inner.get("creator_notes") or ""),
        "system_prompt": str(inner.get("system_prompt") or ""),
        "post_history_instructions": str(inner.get("post_history_instructions") or ""),
        "tags": current_tags,
        "character_book": copy.deepcopy(inner.get("character_book") or {"name": "", "entries": []}),
        "regex_scripts": copy.deepcopy(ext.get("regex_scripts") or []),
    }

    if current_draft:
        for k, v in current_draft.items():
            if k in base_map and v is not None:
                base_map[k] = v

    allowed = SCOPE_ALLOWED_FIELDS[scope]
    return {k: v for k, v in base_map.items() if k in allowed}


def _value_to_diff_lines(val: Any) -> list[str]:
    if isinstance(val, str):
        return val.splitlines()
    return json.dumps(val, ensure_ascii=False, indent=2).splitlines()


def compute_diffs(
    before_map: dict[str, Any],
    proposed_changes: dict[str, Any],
) -> list[AIDiffItem]:
    diffs: list[AIDiffItem] = []
    for field, after_val in proposed_changes.items():
        before_val = before_map.get(field)
        if before_val == after_val:
            continue
        before_lines = _value_to_diff_lines(before_val if before_val is not None else "")
        after_lines = _value_to_diff_lines(after_val if after_val is not None else "")
        udiff = "\n".join(
            difflib.unified_diff(
                before_lines,
                after_lines,
                fromfile=f"before/{field}",
                tofile=f"after/{field}",
                lineterm="",
                n=3,
            )
        )
        diffs.append(
            AIDiffItem(
                field=field,
                label=FIELD_LABELS.get(field, field),
                before=before_val,
                after=after_val,
                unified_diff=udiff,
            )
        )
    return diffs


def run_ai_assist(
    db: Session,
    payload: AIAssistRequest,
    *,
    http_client: httpx.Client | None = None,
) -> AIAssistResponse:
    card = _load_card_with_relations(db, payload.card_id)
    if card is None:
        raise AIEditError("目标角色卡不存在")

    configs = ensure_default_ai_configs(db)
    cfg: AIConfig | None = None
    if payload.config_id:
        cfg = db.get(AIConfig, payload.config_id)
    if cfg is None:
        cfg = next((c for c in configs if c.is_default), configs[0])

    # Collect Global Prompts
    all_prompts = [GlobalPromptItem.model_validate(p) for p in (cfg.global_prompts or [])]
    if payload.global_prompt_ids is not None:
        wanted = set(payload.global_prompt_ids)
        selected_prompts = [p for p in all_prompts if p.id in wanted]
    else:
        selected_prompts = [
            p for p in all_prompts if p.enabled and p.scope in (payload.scope, "all")
        ]

    applied_prompt_names = [p.name for p in selected_prompts]
    prompt_sections = [f"【{p.name}】\n{p.content}" for p in selected_prompts]

    allowed_fields = sorted(SCOPE_ALLOWED_FIELDS[payload.scope])
    system_prompt = (
        "你是 CardVault 的专业 SillyTavern / RP-Hub 角色卡编辑助手。\n"
        + ("\n\n".join(prompt_sections) + "\n\n" if prompt_sections else "")
        + "你必须只输出一个合法的 JSON 对象，结构如下：\n"
        "{\n"
        '  "summary": "用简洁中文概括本次修改要点",\n'
        '  "proposed_changes": { ...仅包含需要修改的字段及其完整新值... }\n'
        "}\n"
        f"当前编辑范围 ({payload.scope}) 允许修改的字段仅限: {', '.join(allowed_fields)}。\n"
        "禁止输出与本次修改无关的字段或任何多余解释。"
    )

    before_map = build_card_snapshot_for_scope(card, payload.scope, payload.current_draft)
    user_prompt = (
        f"当前角色卡相关字段 JSON:\n```json\n{json.dumps(before_map, ensure_ascii=False, indent=2)}\n```\n\n"
        f"用户修改指令:\n{payload.instruction.strip()}"
    )

    raw_response = _complete_with_provider(
        cfg,
        system_prompt,
        user_prompt,
        http_client=http_client,
    )
    parsed = extract_json_from_llm_output(raw_response)

    raw_changes = parsed.get("proposed_changes")
    if not isinstance(raw_changes, dict):
        # Allow flat JSON if model omitted proposed_changes wrapper
        raw_changes = {k: v for k, v in parsed.items() if k in SCOPE_ALLOWED_FIELDS[payload.scope]}

    filtered_changes = {
        k: v for k, v in raw_changes.items() if k in SCOPE_ALLOWED_FIELDS[payload.scope]
    }
    diffs = compute_diffs(before_map, filtered_changes)
    summary = str(parsed.get("summary") or "AI 已生成修改建议").strip()

    return AIAssistResponse(
        summary=summary,
        proposed_changes=filtered_changes,
        diffs=diffs,
        applied_prompts=applied_prompt_names,
        provider=cfg.provider,
        model=cfg.model,
        raw_response=raw_response,
    )


def apply_ai_changes(db: Session, payload: AIApplyRequest) -> AIApplyResponse | None:
    card = _load_card_with_relations(db, payload.card_id)
    if card is None:
        return None

    # PRD 4.7 & 6.4: Create pre-AI snapshot BEFORE writing changes
    note_reason = (payload.summary or payload.instruction or "AI 辅助修改").strip()
    auto_ver = create_version_snapshot(
        db,
        card,
        note=f"AI 修改前自动快照: {note_reason[:80]}",
    )
    db.commit()
    db.refresh(auto_ver)

    changes = payload.proposed_changes or {}
    allowed_fields = set(FIELD_LABELS.keys())
    update_kwargs: dict[str, Any] = {
        k: v for k, v in changes.items() if k in allowed_fields
    }
    update_kwargs["create_version"] = False
    update_payload = CardContentUpdate(**update_kwargs)

    updated_card = save_card_content(db, card.id, update_payload)
    assert updated_card is not None
    return AIApplyResponse(
        card=updated_card,
        auto_backup_version=_version_to_item(auto_ver),
    )
