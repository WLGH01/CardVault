from __future__ import annotations

import base64
import concurrent.futures
import json
import secrets
import tempfile
import threading
import uuid
from datetime import datetime, timedelta, timezone
from itertools import islice
from pathlib import Path
from typing import Any, BinaryIO
from urllib.parse import quote

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session, defer, load_only, selectinload

from app.core.config import Settings, ensure_data_dirs, resolve_api_key
from app.db.models import Card, CardTag, CardVersion, SyncCommand, SyncMapping, SyncTarget, Tag
from app.schemas import (
    ExternalReportRequest,
    ExternalReportResponse,
    SyncAutoResponse,
    SyncCommandAckRequest,
    SyncCommandItem,
    SyncDeployedCard,
    SyncDeployItemResult,
    SyncDeployResponse,
    SyncOverviewResponse,
    SyncPullResponse,
    SyncRemoveResponse,
    SyncTargetConfig,
    SyncTargetType,
    SyncTargetUpdate,
    SyncTestResponse,
)
from app.services.card_hash import compute_body_hash, compute_content_hash, compute_file_md5
from app.services.card_service import (
    _fetch_version_counts,
    _get_or_create_tag,
    card_to_summary,
    export_card_bytes,
    find_duplicate,
    find_cross_platform_card,
    import_card_file,
    reconcile_platform_cards,
    replace_card_avatar,
    soft_delete_cards,
)
from app.services.png_card import CardParseError, parse_card_file

ONLINE_HEARTBEAT_WINDOW = timedelta(seconds=120)
_RPHUB_PULL_LOCK = threading.Lock()
_ST_DIRECTORY_LOCK = threading.Lock()


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _mask_secret(secret: str) -> str:
    if not secret:
        return ""
    if len(secret) <= 6:
        return "*" * len(secret)
    return f"{secret[:4]}••••{secret[-4:]}"


def ensure_default_targets(db: Session) -> dict[str, SyncTarget]:
    defaults = (
        ("sillytavern", "SillyTavern 插件"),
        ("rphub", "RP-Hub 服务端"),
    )
    existing = {t.type: t for t in db.execute(select(SyncTarget)).scalars().all()}
    changed = False
    now = _utcnow()
    for t_type, default_name in defaults:
        if t_type not in existing:
            target = SyncTarget(
                id=str(uuid.uuid4()),
                type=t_type,
                name=default_name,
                endpoint_url="",
                api_key="",
                status="offline",
                created_at=now,
                updated_at=now,
            )
            db.add(target)
            existing[t_type] = target
            changed = True
    if changed:
        db.commit()
        for t in existing.values():
            db.refresh(t)
    return existing


def rotate_api_key(settings: Settings) -> str:
    ensure_data_dirs(settings)
    new_key = f"cv_{secrets.token_hex(24)}"
    settings.api_key_file.write_text(new_key, encoding="utf-8")
    settings.api_key = new_key
    return new_key


def _compute_target_status(target: SyncTarget) -> str:
    if target.type == "sillytavern":
        last = _as_utc(target.last_sync_at)
        if target.status == "online" and last is not None and (_utcnow() - last) <= ONLINE_HEARTBEAT_WINDOW:
            return "online"
        return "offline"
    return target.status


def _build_target_config(db: Session, target: SyncTarget, *, directory_sync: bool = False) -> SyncTargetConfig:
    deployed_count = db.execute(
        select(func.count(func.distinct(SyncMapping.card_id)))
        .join(Card, Card.id == SyncMapping.card_id)
        .where(SyncMapping.target_id == target.id, Card.is_deleted.is_(False),
               ~SyncMapping.remote_id.startswith("pending:"))
    ).scalar_one()

    pending_commands = db.execute(
        select(func.count(SyncCommand.id)).where(
            SyncCommand.target_id == target.id, SyncCommand.status == "pending"
        )
    ).scalar_one()

    return SyncTargetConfig(
        id=target.id,
        type=target.type,  # type: ignore[arg-type]
        name=target.name,
        endpoint_url=target.endpoint_url,
        has_api_key=bool(target.api_key),
        api_key_preview=_mask_secret(target.api_key),
        status=target.status if directory_sync else _compute_target_status(target),
        last_sync_at=target.last_sync_at,
        inventory_at=target.inventory_at,
        directory_sync=directory_sync,
        deployed_count=int(deployed_count),
        pending_commands=int(pending_commands),
    )


def _list_deployed_cards(db: Session, target_id: str) -> list[SyncDeployedCard]:
    mappings = (
        db.execute(
            select(SyncMapping)
            .join(Card, Card.id == SyncMapping.card_id)
            .options(
                selectinload(SyncMapping.card).defer(Card.card_data),
                selectinload(SyncMapping.card)
                .selectinload(Card.card_tags)
                .selectinload(CardTag.tag),
                selectinload(SyncMapping.card)
                .selectinload(Card.sync_mappings)
                .selectinload(SyncMapping.target),
            )
            .where(SyncMapping.target_id == target_id, Card.is_deleted.is_(False))
            .order_by(SyncMapping.synced_at.desc())
        )
        .scalars()
        .all()
    )
    card_ids = [m.card_id for m in mappings]
    version_counts = _fetch_version_counts(db, card_ids)

    out: list[SyncDeployedCard] = []
    for m in mappings:
        state = "pending" if m.remote_id.startswith("pending:") else "synced"
        summary = card_to_summary(m.card, version_count=version_counts.get(m.card_id, 1))
        if m.remote_name:
            summary.name = m.remote_name
        out.append(
            SyncDeployedCard(
                mapping_id=m.id,
                card_id=m.card_id,
                remote_id=m.remote_id,
                sync_state=state,
                synced_at=m.synced_at,
                card=summary,
            )
        )
    return out


def get_sync_overview(db: Session, settings: Settings) -> SyncOverviewResponse:
    targets = ensure_default_targets(db)
    api_key = resolve_api_key(settings)
    st_target = targets["sillytavern"]
    rp_target = targets["rphub"]
    return SyncOverviewResponse(
        api_key=api_key,
        targets=[
            _build_target_config(db, st_target, directory_sync=bool(settings.st_characters_dir)),
            _build_target_config(db, rp_target),
        ],
        sillytavern_cards=_list_deployed_cards(db, st_target.id),
        rphub_cards=_list_deployed_cards(db, rp_target.id),
    )


def update_sync_target(
    db: Session,
    target_type: SyncTargetType,
    payload: SyncTargetUpdate,
) -> SyncTargetConfig:
    targets = ensure_default_targets(db)
    target = targets[target_type]
    if payload.name is not None:
        target.name = payload.name.strip()
    if payload.endpoint_url is not None:
        target.endpoint_url = payload.endpoint_url.strip().rstrip("/")
    if payload.api_key is not None and payload.api_key.strip():
        target.api_key = payload.api_key.strip()
    target.updated_at = _utcnow()
    db.commit()
    db.refresh(target)
    return _build_target_config(db, target)


def _upsert_mapping(db: Session, card_id: str, target_id: str, remote_id: str) -> SyncMapping:
    existing = (
        db.execute(
            select(SyncMapping).where(
                SyncMapping.card_id == card_id,
                SyncMapping.target_id == target_id,
            )
        )
        .scalars()
        .first()
    )
    now = _utcnow()
    if existing is not None:
        if existing.remote_id != remote_id:
            existing.remote_name = None
        existing.remote_id = remote_id
        existing.synced_at = now
        return existing
    mapping = SyncMapping(
        id=str(uuid.uuid4()),
        card_id=card_id,
        target_id=target_id,
        remote_id=remote_id,
        synced_at=now,
    )
    db.add(mapping)
    db.flush()
    return mapping


def _find_existing_card_by_name(db: Session, name: str) -> Card | None:
    normalized = name.strip().lower()
    if not normalized:
        return None
    return (
        db.execute(
            select(Card)
            .where(Card.is_deleted.is_(False), func.lower(func.trim(Card.name)) == normalized)
            .order_by(Card.avatar_path.is_(None), Card.created_at.asc())
        )
        .scalars()
        .first()
    )


def _upgrade_platform_support(card: Card, target_type: SyncTargetType) -> None:
    if card.platform_support != "both" and card.platform_support != target_type:
        card.platform_support = "both"


def _sync_tags_for_card(
    db: Session,
    card_id: str,
    raw_tags: list[Any],
    *,
    source: str = "st_import",
    tag_cache: dict[str, set[int]] | None = None,
) -> int:
    if not raw_tags:
        return 0
    if tag_cache is not None and card_id in tag_cache:
        existing_tag_ids = tag_cache[card_id]
    else:
        existing_tag_ids = {
            ct.tag_id
            for ct in db.execute(select(CardTag).where(CardTag.card_id == card_id)).scalars().all()
        }
        if tag_cache is not None:
            tag_cache[card_id] = existing_tag_ids

    added = 0
    for raw_tag in raw_tags:
        if not isinstance(raw_tag, str):
            continue
        cleaned = raw_tag.strip()
        if not cleaned:
            continue
        tag = _get_or_create_tag(db, cleaned)
        if tag.id not in existing_tag_ids:
            db.add(CardTag(card_id=card_id, tag_id=tag.id, source=source))
            existing_tag_ids.add(tag.id)
            added += 1
    if added:
        db.flush()
    return added


def _card_has_avatar_file(settings: Settings, card: Card) -> bool:
    if not card.avatar_path:
        return False
    return (settings.data_dir / card.avatar_path).is_file()


def _attach_avatar_if_missing(
    db: Session,
    settings: Settings,
    card_id: str,
    avatar_bytes: bytes | None,
) -> bool:
    if not avatar_bytes:
        return False
    card = db.get(Card, card_id)
    if card is None or _card_has_avatar_file(settings, card):
        return False
    try:
        detail = replace_card_avatar(db, settings, card_id, avatar_bytes)
    except CardParseError:
        return False
    if detail is None:
        return False
    refreshed = db.get(Card, card_id)
    if refreshed is not None and refreshed.avatar_path:
        versions_missing = (
            db.execute(
                select(CardVersion).options(defer(CardVersion.snapshot_data)).where(
                    CardVersion.card_id == card_id,
                    CardVersion.avatar_path.is_(None),
                )
            )
            .scalars()
            .all()
        )
        for ver in versions_missing:
            ver.avatar_path = refreshed.avatar_path
        if versions_missing:
            db.commit()
    return True


def _fetch_rphub_avatar_bytes(
    client_ctx: httpx.Client,
    target: SyncTarget,
    item: dict[str, Any],
    remote_id: str,
) -> bytes | None:
    raw_b64 = item.get("avatar_base64")
    if isinstance(raw_b64, str) and raw_b64.strip():
        encoded = raw_b64.strip()
        if "," in encoded and encoded.lower().startswith("data:"):
            encoded = encoded.split(",", 1)[1]
        try:
            decoded = base64.b64decode(encoded)
            if decoded:
                return decoded
        except Exception:
            pass

    avatar_url = item.get("avatar_url")
    req_url = ""
    if isinstance(avatar_url, str) and avatar_url.strip():
        candidate = avatar_url.strip()
        if candidate.startswith(("http://", "https://")):
            req_url = candidate
        else:
            req_url = f"{target.endpoint_url.rstrip('/')}/{candidate.lstrip('/')}"
    elif item.get("has_avatar") and remote_id:
        req_url = f"{target.endpoint_url.rstrip('/')}/api/sync/avatar/{quote(remote_id, safe='')}"

    if not req_url:
        return None

    try:
        headers = {}
        if target.api_key:
            headers["X-API-Key"] = target.api_key
        resp = client_ctx.get(req_url, headers=headers)
        _release_buffered_stream(resp)
        if resp.status_code == 200 and resp.content:
            return resp.content
    except Exception:
        return None
    return None


def _rphub_headers(target: SyncTarget) -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    if target.api_key:
        headers["X-API-Key"] = target.api_key
    return headers


def deploy_cards_to_target(
    db: Session,
    settings: Settings,
    target_type: SyncTargetType,
    card_ids: list[str],
    *,
    http_client: httpx.Client | None = None,
) -> SyncDeployResponse:
    targets = ensure_default_targets(db)
    target = targets[target_type]
    now = _utcnow()

    results: list[SyncDeployItemResult] = []
    deployed_count = 0
    failed_count = 0
    use_direct_http = target_type == "rphub" and bool(target.endpoint_url.strip())

    client_ctx = http_client if http_client is not None else httpx.Client(timeout=20.0)
    should_close = http_client is None
    try:
        if use_direct_http and len(card_ids) > 1:
            endpoint_url = target.endpoint_url
            req_headers = _rphub_headers(target)

            def _post_one(item: tuple[int, str, str, dict[str, Any]]) -> tuple[int, str, str, str | None, str | None]:
                idx, cid, card_id, body = item
                try:
                    resp = client_ctx.post(
                        f"{endpoint_url}/api/sync/import",
                        headers=req_headers,
                        json=body,
                    )
                    _release_buffered_stream(resp)
                    if resp.status_code >= 400:
                        raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:200]}")
                    resp_json = resp.json() if resp.content else {}
                    remote_id = str(resp_json.get("remote_id") or card_id)
                    return idx, cid, card_id, remote_id, None
                except Exception as exc:
                    return idx, cid, card_id, None, str(exc)

            ordered_results: list[SyncDeployItemResult | None] = [None] * len(card_ids)
            # Keep at most one worker batch of PNGs and JSON payloads in flight.
            for start in range(0, len(card_ids), 4):
                batch_ids = card_ids[start:start + 4]
                unique_ids = list(dict.fromkeys(batch_ids))
                loaded_cards = (
                    db.execute(
                        select(Card)
                        .options(selectinload(Card.card_tags).selectinload(CardTag.tag))
                        .where(Card.id.in_(unique_ids), Card.is_deleted.is_(False))
                    )
                    .scalars()
                    .all()
                )
                cards_by_id = {c.id: c for c in loaded_cards}

                prepared: list[tuple[int, str, str, dict[str, Any]]] = []
                for idx, cid in enumerate(batch_ids, start):
                    card = cards_by_id.get(cid)
                    if card is None:
                        failed_count += 1
                        ordered_results[idx] = SyncDeployItemResult(
                            card_id=cid,
                            success=False,
                            mode="direct",
                            error="角色卡不存在或已移入回收站",
                        )
                        continue
                    exported = export_card_bytes(db, settings, cid, fmt="png")
                    assert exported is not None
                    png_bytes, filename, _ = exported
                    tags = [ct.tag.name for ct in card.card_tags if ct.tag is not None]
                    body = {
                        "card_id": card.id,
                        "name": card.name,
                        "filename": filename,
                        "card_data": card.card_data or {},
                        "tags": tags,
                        "png_base64": base64.b64encode(png_bytes).decode("ascii"),
                    }
                    prepared.append((idx, cid, card.id, body))
                    del body, exported, png_bytes

                if prepared:
                    max_workers = min(4, len(prepared))
                    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool:
                        post_outcomes = list(pool.map(_post_one, prepared))
                    for idx, cid, card_id, remote_id, err in post_outcomes:
                        if err is None and remote_id is not None:
                            _upsert_mapping(db, card_id, target.id, remote_id)
                            _upgrade_platform_support(cards_by_id[card_id], target_type)
                            target.status = "online"
                            target.last_sync_at = now
                            deployed_count += 1
                            ordered_results[idx] = SyncDeployItemResult(
                                card_id=cid,
                                success=True,
                                mode="direct",
                                remote_id=remote_id,
                            )
                        else:
                            target.status = "error"
                            failed_count += 1
                            ordered_results[idx] = SyncDeployItemResult(
                                card_id=cid,
                                success=False,
                                mode="direct",
                                error=err or "部署失败",
                            )

                # Dirty ORM instances can stay in the session until commit.
                for loaded in loaded_cards:
                    if loaded in db.dirty:
                        db.expire(loaded, ["card_data"])
                prepared.clear()

            results = [r for r in ordered_results if r is not None]
        else:
            for cid in card_ids:
                card = (
                    db.execute(
                        select(Card)
                        .options(selectinload(Card.card_tags).selectinload(CardTag.tag))
                        .where(Card.id == cid, Card.is_deleted.is_(False))
                    )
                    .scalar_one_or_none()
                )
                if card is None:
                    failed_count += 1
                    results.append(
                        SyncDeployItemResult(
                            card_id=cid,
                            success=False,
                            mode="direct" if use_direct_http else "queued",
                            error="角色卡不存在或已移入回收站",
                        )
                    )
                    continue

                if use_direct_http:
                    exported = export_card_bytes(db, settings, cid, fmt="png")
                    assert exported is not None
                    png_bytes, filename, _ = exported
                    tags = [ct.tag.name for ct in card.card_tags if ct.tag is not None]
                    body = {
                        "card_id": card.id,
                        "name": card.name,
                        "filename": filename,
                        "card_data": card.card_data or {},
                        "tags": tags,
                        "png_base64": base64.b64encode(png_bytes).decode("ascii"),
                    }
                    try:
                        resp = client_ctx.post(
                            f"{target.endpoint_url}/api/sync/import",
                            headers=_rphub_headers(target),
                            json=body,
                        )
                        if resp.status_code >= 400:
                            raise RuntimeError(f"HTTP {resp.status_code}: {resp.text[:200]}")
                        resp_json = resp.json() if resp.content else {}
                        remote_id = str(resp_json.get("remote_id") or card.id)
                        _upsert_mapping(db, card.id, target.id, remote_id)
                        _upgrade_platform_support(card, target_type)
                        target.status = "online"
                        target.last_sync_at = now
                        deployed_count += 1
                        results.append(
                            SyncDeployItemResult(
                                card_id=cid,
                                success=True,
                                mode="direct",
                                remote_id=remote_id,
                            )
                        )
                    except Exception as exc:
                        target.status = "error"
                        failed_count += 1
                        results.append(
                            SyncDeployItemResult(
                                card_id=cid,
                                success=False,
                                mode="direct",
                                error=str(exc),
                            )
                        )
                else:
                    # Queue command for browser-side SillyTavern extension (or unconfigured RP-Hub)
                    pending_cmd = db.execute(
                        select(SyncCommand).where(
                            SyncCommand.target_id == target.id,
                            SyncCommand.card_id == card.id,
                            SyncCommand.action == "deploy",
                            SyncCommand.status == "pending",
                        )
                    ).scalar_one_or_none()
                    if pending_cmd is None:
                        db.add(
                            SyncCommand(
                                id=str(uuid.uuid4()),
                                target_id=target.id,
                                card_id=card.id,
                                action="deploy",
                                remote_id="",
                                status="pending",
                                created_at=now,
                            )
                        )
                    existing_map = db.execute(
                        select(SyncMapping).where(
                            SyncMapping.card_id == card.id,
                            SyncMapping.target_id == target.id,
                        )
                    ).scalar_one_or_none()
                    next_remote = (
                        existing_map.remote_id
                        if existing_map and not existing_map.remote_id.startswith("pending:")
                        else f"pending:{card.id}"
                    )
                    _upsert_mapping(db, card.id, target.id, next_remote)
                    deployed_count += 1
                    results.append(
                        SyncDeployItemResult(
                            card_id=cid,
                            success=True,
                            mode="queued",
                            remote_id=next_remote,
                        )
                    )
    finally:
        if should_close:
            client_ctx.close()

    db.commit()
    return SyncDeployResponse(
        target_type=target_type,
        deployed_count=deployed_count,
        failed_count=failed_count,
        results=results,
    )


def remove_cards_from_target(
    db: Session,
    target_type: SyncTargetType,
    card_ids: list[str],
    *,
    also_trash: bool = False,
    http_client: httpx.Client | None = None,
) -> SyncRemoveResponse:
    targets = ensure_default_targets(db)
    target = targets[target_type]
    now = _utcnow()

    mappings = (
        db.execute(
            select(SyncMapping).where(
                SyncMapping.target_id == target.id,
                SyncMapping.card_id.in_(card_ids),
            )
        )
        .scalars()
        .all()
    )

    use_direct_http = target_type == "rphub" and bool(target.endpoint_url.strip())
    remote_ids = [
        m.remote_id for m in mappings if m.remote_id and not m.remote_id.startswith("pending:")
    ]

    if use_direct_http and (remote_ids or card_ids):
        client_ctx = http_client if http_client is not None else httpx.Client(timeout=15.0)
        should_close = http_client is None
        try:
            resp = client_ctx.post(
                f"{target.endpoint_url}/api/sync/delete",
                headers=_rphub_headers(target),
                json={"remote_ids": remote_ids, "card_ids": card_ids},
            )
            resp.raise_for_status()
            if not resp.json().get("ok"):
                raise ValueError("RP-Hub refused removal")
            target.status = "online"
            target.last_sync_at = now
        except Exception:
            target.status = "error"
            db.commit()
            raise ValueError("RP-Hub 未确认移除，已保留部署记录")
        finally:
            if should_close:
                client_ctx.close()
    elif not use_direct_http:
        # Cancel any pending deploys for these cards and enqueue remove for real remote_ids
        pending_deploys = (
            db.execute(
                select(SyncCommand).where(
                    SyncCommand.target_id == target.id,
                    SyncCommand.card_id.in_(card_ids),
                    SyncCommand.action == "deploy",
                    SyncCommand.status == "pending",
                )
            )
            .scalars()
            .all()
        )
        for cmd in pending_deploys:
            cmd.status = "completed"
            cmd.completed_at = now

        for m in mappings:
            if m.remote_id and not m.remote_id.startswith("pending:"):
                db.add(
                    SyncCommand(
                        id=str(uuid.uuid4()),
                        target_id=target.id,
                        card_id=m.card_id,
                        action="remove",
                        remote_id=m.remote_id,
                        status="pending",
                        created_at=now,
                    )
                )

    removed_count = len(mappings)
    for m in mappings:
        # A queued removal is not proof the remote PNG was removed.
        if use_direct_http or m.remote_id.startswith("pending:"):
            db.delete(m)
    db.commit()

    trashed_count = 0
    if also_trash:
        trashed_count, _ = soft_delete_cards(db, card_ids)

    return SyncRemoveResponse(
        removed_count=removed_count,
        trashed_count=trashed_count,
        mode="direct" if use_direct_http else "queued",
    )


def test_target_connection(
    db: Session,
    target_type: SyncTargetType,
    *,
    http_client: httpx.Client | None = None,
) -> SyncTestResponse:
    targets = ensure_default_targets(db)
    target = targets[target_type]

    if target_type == "sillytavern":
        status = _compute_target_status(target)
        reachable = status == "online"
        msg = (
            "SillyTavern 插件在线，心跳正常"
            if reachable
            else "等待 SillyTavern 插件心跳（请在酒馆扩展面板填写 CardVault 地址与 X-API-Key 并开启轮询）"
        )
        return SyncTestResponse(
            target_type=target_type,
            status=status,
            reachable=reachable,
            message=msg,
        )

    if not target.endpoint_url.strip():
        return SyncTestResponse(
            target_type=target_type,
            status="offline",
            reachable=False,
            message="请先配置 RP-Hub 服务端地址",
        )

    client_ctx = http_client if http_client is not None else httpx.Client(timeout=10.0)
    should_close = http_client is None
    try:
        resp = client_ctx.get(
            f"{target.endpoint_url}/api/sync/list",
            headers=_rphub_headers(target),
        )
        if resp.status_code >= 400:
            target.status = "error"
            db.commit()
            return SyncTestResponse(
                target_type=target_type,
                status="error",
                reachable=False,
                message=f"RP-Hub 返回 HTTP {resp.status_code}",
            )
        payload = resp.json() if resp.content else {}
        remote_cards = payload.get("cards") if isinstance(payload, dict) else []
        count = len(remote_cards) if isinstance(remote_cards, list) else 0
        target.status = "online"
        target.last_sync_at = _utcnow()
        db.commit()
        return SyncTestResponse(
            target_type=target_type,
            status="online",
            reachable=True,
            message=f"连接成功，RP-Hub 当前共有 {count} 张角色卡",
            remote_card_count=count,
        )
    except Exception as exc:
        target.status = "error"
        db.commit()
        return SyncTestResponse(
            target_type=target_type,
            status="error",
            reachable=False,
            message=f"连接 RP-Hub 失败: {exc}",
        )
    finally:
        if should_close:
            client_ctx.close()


def _reconcile_stale_mappings(
    db: Session,
    target_id: str,
    keep_card_ids: set[str],
    *,
    keep_remote_ids: set[str] | None = None,
    protected_card_ids: set[str] | None = None,
) -> int:
    """Remove non-pending SyncMapping rows for cards no longer present on the remote client."""
    existing_mappings = (
        db.execute(select(SyncMapping).where(SyncMapping.target_id == target_id))
        .scalars()
        .all()
    )
    removed = 0
    keep_remotes = keep_remote_ids or set()
    protected = protected_card_ids or set()
    for mapping in existing_mappings:
        if mapping.remote_id.startswith("pending:") and db.scalar(
            select(SyncCommand.id).where(SyncCommand.target_id == target_id,
                                         SyncCommand.card_id == mapping.card_id,
                                         SyncCommand.action == "deploy", SyncCommand.status == "pending")
        ):
            continue
        if mapping.card_id in keep_card_ids or mapping.card_id in protected:
            continue
        if mapping.remote_id in keep_remotes:
            continue
        db.delete(mapping)
        removed += 1
    return removed


_PULL_BATCH_SIZE = 6


def _release_buffered_stream(response: httpx.Response) -> None:
    # HTTPX wraps the stream with a back-reference to its response. Once
    # buffered and closed, break that cycle so large bodies don't wait for GC.
    if response.is_closed:
        response.stream = httpx.ByteStream(b"")


def _hydrate_inventory(
    db: Session, target: SyncTarget, client: httpx.Client, rows: list[dict],
    spool: BinaryIO, *, new_only: bool,
) -> dict[str, int]:
    """Validate the entire snapshot before importing or removing any mappings.

    RP-Hub inventory has no revision, tags or avatar flags. Full checks still
    need those fields, but mapped cards never consume the body in the fast path.
    Stage new bodies separately so batches don't accumulate in memory.
    """
    known = set(db.scalars(select(SyncMapping.remote_id).where(SyncMapping.target_id == target.id)))
    requested = {}
    for row in rows:
        rid = row.get("remote_id")
        if not isinstance(rid, str) or not rid.strip() or rid != rid.strip() or rid in requested:
            raise ValueError("Invalid remote inventory ID")
        requested[rid] = row
    ids = [rid for rid in requested if not new_only or rid not in known]
    offsets = {}
    for start in range(0, len(ids), _PULL_BATCH_SIZE):
        batch = ids[start:start + _PULL_BATCH_SIZE]
        response = client.get(f"{target.endpoint_url}/api/sync/list",
                              headers=_rphub_headers(target), params={"id": batch})
        _release_buffered_stream(response)
        response.raise_for_status()
        data = response.json()
        del response
        if (not isinstance(data, dict) or data.get("ok") is False
                or not data.get("partial") or not isinstance(data.get("cards"), list)):
            raise ValueError("Invalid RP-Hub detail response")
        pending = set(batch)
        for item in data["cards"]:
            rid = item.get("remote_id") if isinstance(item, dict) else None
            if rid not in pending:
                raise ValueError("Unexpected RP-Hub detail ID")
            pending.remove(rid)
            if rid in known:
                requested[rid].update({key: item[key] for key in (
                    "name", "tags", "has_avatar", "avatar_url", "avatar_base64"
                ) if key in item})
            else:
                offsets[rid] = spool.tell()
                spool.write(json.dumps(item, ensure_ascii=False).encode("utf-8") + b"\n")
            del item
        if pending:
            raise ValueError("RP-Hub inventory changed during sync")
        del data
    return offsets


def _staged_cards(rows: list[dict], offsets: dict[str, int], spool: BinaryIO):
    for row in rows:
        if offsets and row.get("remote_id") in offsets:
            spool.seek(offsets[row["remote_id"]])
            row.update(json.loads(spool.readline()))
        yield row
        row.clear()


def _avatar_source(item: dict) -> dict:
    return {key: item[key] for key in ("has_avatar", "avatar_url", "avatar_base64") if key in item}


def pull_from_target(
    db: Session,
    settings: Settings,
    target_type: SyncTargetType,
    *,
    http_client: httpx.Client | None = None,
    remote_ids: list[str] | None = None,
    inventory: bool = False,
) -> SyncPullResponse:
    targets = ensure_default_targets(db)
    target = targets[target_type]
    now = _utcnow()

    if target_type == "sillytavern" and settings.st_characters_dir:
        return sync_st_directory(db, settings)

    if target_type == "sillytavern":
        existing_pull = (
            db.execute(
                select(SyncCommand).where(
                    SyncCommand.target_id == target.id,
                    SyncCommand.action == "pull_all",
                    SyncCommand.status == "pending",
                )
            )
            .scalars()
            .first()
        )
        if existing_pull is not None:
            return SyncPullResponse(
                target_type=target_type,
                mode="queued",
                queued_command_id=existing_pull.id,
                message="队列中已有待执行的拉取指令，等待 SillyTavern 插件轮询上报（支持 MD5/哈希自动去重）",
            )

        cmd = SyncCommand(
            id=str(uuid.uuid4()),
            target_id=target.id,
            card_id=None,
            action="pull_all",
            remote_id="",
            status="pending",
            created_at=now,
        )
        db.add(cmd)
        db.commit()
        return SyncPullResponse(
            target_type=target_type,
            mode="queued",
            queued_command_id=cmd.id,
            message="已加入同步队列，等待 SillyTavern 插件拉取并上报本地角色卡（支持 MD5/哈希去重）",
        )

    if not target.endpoint_url.strip():
        return SyncPullResponse(
            target_type=target_type,
            mode="direct",
            message="请先配置 RP-Hub 服务端地址",
        )

    with _RPHUB_PULL_LOCK:
        client_ctx = http_client if http_client is not None else httpx.Client(timeout=20.0)
        should_close = http_client is None
        matched_count = 0
        imported_count = 0
        removed_count = 0
        seen_card_ids: set[str] = set()
        spool = tempfile.SpooledTemporaryFile(max_size=1024 * 1024)
        offsets = {}
        avatars: dict[str, tuple[dict, str]] = {}
        tag_cache: dict[str, set[int]] = {}
        try:
            try:
                resp = client_ctx.get(
                    f"{target.endpoint_url}/api/sync/list",
                    headers=_rphub_headers(target),
                    params={"id": remote_ids} if remote_ids else {"inventory": "1"},
                )
                _release_buffered_stream(resp)
                if resp.status_code >= 400:
                    target.status = "error"
                    db.commit()
                    return SyncPullResponse(
                        target_type=target_type,
                        mode="direct",
                        message=f"拉取失败: HTTP {resp.status_code}",
                    )
                payload = resp.json() if resp.content else {}
                if (not isinstance(payload, dict) or payload.get("ok") is False
                        or not isinstance(payload.get("cards"), list)
                        or not all(isinstance(row, dict) and any(row.get(k) for k in
                                   ("remote_id", "uuid", "id", "name")) for row in payload["cards"])):
                    raise ValueError("无效的远端清单，保留上次记录")
                del resp
                if payload.get("inventory"):
                    offsets = _hydrate_inventory(
                        db, target, client_ctx, payload["cards"], spool, new_only=inventory,
                    )
            except Exception as exc:
                target.status = "error"
                db.commit()
                return SyncPullResponse(
                    target_type=target_type,
                    mode="direct",
                    message=f"拉取失败: {exc}",
                )

            remote_cards = _staged_cards(payload["cards"], offsets, spool)

            filters = [SyncMapping.target_id == target.id]
            if remote_ids:
                filters.append(SyncMapping.remote_id.in_(remote_ids))
            existing_mappings = (
                db.execute(
                    select(SyncMapping)
                    .options(
                        # Include both states so SQLite can use the covering index
                        # without reading overflow pages behind card_data.
                        selectinload(SyncMapping.card.and_(Card.is_deleted.in_([False, True])))
                        .load_only(Card.id, Card.is_deleted, Card.platform_support, Card.avatar_path)
                        .selectinload(Card.card_tags)
                        .selectinload(CardTag.tag),
                    )
                    .where(*filters)
                )
                .scalars()
                .all()
            )
            existing_by_remote: dict[str, SyncMapping] = {
                m.remote_id: m for m in existing_mappings if m.remote_id
            }

            for item in remote_cards:
                if not isinstance(item, dict):
                    continue
                remote_id = str(item.get("remote_id") or item.get("uuid") or item.get("id") or "").strip()
                name = str(item.get("name") or "").strip()
                if not remote_id and not name:
                    continue

                item_tags = item.get("tags") if isinstance(item.get("tags"), list) else []

                # Fast-path for already-mapped cards: skip heavy parsing/hashing when remote_id is known
                fast_card: Card | None = None
                if remote_id and remote_id in existing_by_remote:
                    candidate = existing_by_remote[remote_id].card
                    if candidate is not None and candidate.is_deleted:
                        seen_card_ids.add(candidate.id)
                        continue
                    if candidate is not None and not candidate.is_deleted:
                        fast_card = candidate
                if fast_card is None and item.get("card_id"):
                    candidate = db.get(Card, str(item["card_id"]))
                    if candidate is not None and not candidate.is_deleted:
                        fast_card = candidate

                if fast_card is not None:
                    mapping = existing_by_remote.get(remote_id)
                    if mapping is None or mapping.card_id != fast_card.id:
                        mapping = _upsert_mapping(db, fast_card.id, target.id, remote_id or fast_card.id)
                    if name and mapping.remote_name != name:
                        mapping.remote_name = name
                    _upgrade_platform_support(fast_card, "rphub")
                    if item_tags:
                        existing_tag_names = {
                            ct.tag.name.lower()
                            for ct in fast_card.card_tags
                            if ct.tag is not None
                        }
                        missing_tags = [
                            t for t in item_tags
                            if isinstance(t, str) and t.strip() and t.strip().lower() not in existing_tag_names
                        ]
                        if missing_tags:
                            _sync_tags_for_card(
                                db, fast_card.id, missing_tags, source="st_import", tag_cache=tag_cache
                            )
                    if (item.get("has_avatar") or item.get("avatar_url") or item.get("avatar_base64")) and not _card_has_avatar_file(settings, fast_card):
                        avatars[fast_card.id] = (_avatar_source(item), remote_id)
                    seen_card_ids.add(fast_card.id)
                    matched_count += 1
                    continue

                raw_bytes: bytes | None = None
                filename = f"{name or remote_id or 'rphub_card'}.json"
                if isinstance(item.get("png_base64"), str) and item["png_base64"].strip():
                    try:
                        raw_bytes = base64.b64decode(item["png_base64"])
                        filename = f"{name or remote_id}.png"
                    except Exception:
                        raw_bytes = None
                if raw_bytes is None and isinstance(item.get("card_data"), dict):
                    raw_bytes = json.dumps(item["card_data"], ensure_ascii=False).encode("utf-8")

                item_card_data: dict[str, Any] | None = (
                    item["card_data"] if isinstance(item.get("card_data"), dict) else None
                )
                effective_name = name
                if item_card_data is None and raw_bytes is not None:
                    try:
                        parsed_item = parse_card_file(filename, raw_bytes)
                        item_card_data = parsed_item.card_data
                        if not effective_name:
                            effective_name = parsed_item.name
                    except CardParseError:
                        item_card_data = None

                item_file_md5 = compute_file_md5(raw_bytes) if raw_bytes is not None else None
                item_content_hash = (
                    compute_content_hash(item_card_data) if item_card_data is not None else None
                )
                item_body_hash = compute_body_hash(item_card_data) if item_card_data is not None else None

                card = find_duplicate(
                    db,
                    file_md5=item_file_md5,
                    content_hash=item_content_hash,
                    body_hash=item_body_hash,
                )

                if card is None and item_card_data:
                    card = find_cross_platform_card(db, "rphub", effective_name, item_card_data)
                if card is None and effective_name and raw_bytes is None:
                    card = _find_existing_card_by_name(db, effective_name)

                if card is not None and not card.is_deleted:
                    _upsert_mapping(db, card.id, target.id, remote_id or card.id).remote_name = name or None
                    _upgrade_platform_support(card, "rphub")
                    _sync_tags_for_card(db, card.id, item_tags, source="st_import", tag_cache=tag_cache)
                    if not _card_has_avatar_file(settings, card):
                        avatar_bytes = None
                        if isinstance(item.get("png_base64"), str) and item["png_base64"].strip():
                            try:
                                avatar_bytes = base64.b64decode(item["png_base64"])
                            except Exception:
                                avatar_bytes = None
                        if avatar_bytes is None:
                            avatars[card.id] = (_avatar_source(item), remote_id)
                        else:
                            _attach_avatar_if_missing(db, settings, card.id, avatar_bytes)
                    seen_card_ids.add(card.id)
                    matched_count += 1
                elif raw_bytes is not None:
                    imp = import_card_file(
                        db,
                        settings,
                        filename,
                        raw_bytes,
                        sync_import=True,
                        platform_support="rphub",
                        extra_tags=[str(t) for t in item_tags if isinstance(t, str)],
                    )
                    if imp.success and imp.card is not None:
                        _upsert_mapping(db, imp.card.id, target.id, remote_id or imp.card.id).remote_name = name or None
                        if not imp.card.has_avatar and any(item.get(k) for k in ("has_avatar", "avatar_url", "avatar_base64")):
                            avatars[imp.card.id] = (_avatar_source(item), remote_id)
                        seen_card_ids.add(imp.card.id)
                        if imp.duplicate:
                            matched_count += 1
                        else:
                            imported_count += 1

            if remote_ids is None and not payload.get("partial"):
                target.inventory_at = now
                removed_count = _reconcile_stale_mappings(db, target.id, seen_card_ids)

            # Release SQLite writes before network I/O. Workers never touch the session.
            if avatars:
                remote = SyncTarget(endpoint_url=target.endpoint_url, api_key=target.api_key)
                db.commit()
                jobs = iter(avatars.items())
                with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
                    while batch := list(islice(jobs, 4)):
                        downloads = [
                            (cid, pool.submit(_fetch_rphub_avatar_bytes, client_ctx, remote, data, rid))
                            for cid, (data, rid) in batch
                        ]
                        for cid, future in downloads:
                            _attach_avatar_if_missing(db, settings, cid, future.result())
        finally:
            spool.close()
            if should_close:
                client_ctx.close()

        target.status = "online"
        target.last_sync_at = now
        if not remote_ids:
            reconcile_platform_cards(db)
        db.commit()
        msg = f"已完成 RP-Hub 同步：库内已存在去重 {matched_count} 张，新导入 {imported_count} 张"
        if removed_count > 0:
            msg += f"，清理远端已移除 {removed_count} 张"
        return SyncPullResponse(
            target_type=target_type,
            mode="direct",
            matched_count=matched_count,
            imported_count=imported_count,
            removed_count=removed_count,
            message=msg,
        )


def auto_sync_targets(
    db: Session,
    settings: Settings,
    *,
    force_st: bool = False,
    http_client: httpx.Client | None = None,
) -> SyncAutoResponse:
    """Sync RP-Hub immediately (when configured) and trigger SillyTavern pull when online."""
    targets = ensure_default_targets(db)
    st_target = targets["sillytavern"]
    rp_target = targets["rphub"]

    # Wake the plugin first so the two inventories can be verified concurrently.
    if settings.st_characters_dir or _compute_target_status(st_target) == "online" or force_st:
        st_result = pull_from_target(db, settings, "sillytavern")
    else:
        st_result = SyncPullResponse(target_type="sillytavern", mode="queued",
                                     message="酒馆插件离线，暂时显示上次核对结果")

    if rp_target.endpoint_url.strip():
        if http_client is not None:
            rp_result = pull_from_target(db, settings, "rphub", http_client=http_client, inventory=True)
        else:
            with httpx.Client(timeout=httpx.Timeout(15.0, connect=2.0)) as fast_client:
                rp_result = pull_from_target(db, settings, "rphub", http_client=fast_client, inventory=True)
    else:
        rp_result = SyncPullResponse(
            target_type="rphub",
            mode="direct",
            message="未配置 RP-Hub 服务端地址，已跳过自动同步",
        )

    return SyncAutoResponse(
        sillytavern=st_result,
        rphub=rp_result,
        synced_at=_utcnow(),
    )


# --- External Client Endpoints (SillyTavern Extension / RP-Hub) ---


def external_ping(db: Session, target_type: SyncTargetType) -> dict[str, Any]:
    targets = ensure_default_targets(db)
    target = targets[target_type]
    now = _utcnow()
    target.status = "online"
    target.last_sync_at = now
    db.commit()
    return {"ok": True, "target_type": target_type, "last_sync_at": now}


def external_report_cards(
    db: Session,
    payload: ExternalReportRequest,
) -> ExternalReportResponse:
    targets = ensure_default_targets(db)
    target = targets[payload.target_type]
    now = _utcnow()
    target.status = "online"
    target.last_sync_at = now

    matched_count = 0
    tags_synced_count = 0
    unmatched: list[str] = []
    matched_card_ids: set[str] = set()
    reported_remote_ids: set[str] = set()
    tag_cache: dict[str, set[int]] = {}

    mappings = db.scalars(
        select(SyncMapping).where(SyncMapping.target_id == target.id)
        .options(selectinload(SyncMapping.card).load_only(Card.id, Card.is_deleted, Card.platform_support))
    ).all()
    by_remote = {m.remote_id: m for m in mappings}
    known_tags = {}
    if any(rc.tags for rc in payload.cards):
        known_tags = {name.lower(): tid for tid, name in db.execute(select(Tag.id, Tag.name))}
        tag_cache = {m.card_id: set() for m in mappings}
        for cid, tid in db.execute(
            select(CardTag.card_id, CardTag.tag_id)
            .join(SyncMapping, SyncMapping.card_id == CardTag.card_id)
            .where(SyncMapping.target_id == target.id)
        ):
            tag_cache[cid].add(tid)
    by_name = {}
    if not payload.verify_new_cards and any(rc.remote_id not in by_remote for rc in payload.cards):
        for candidate in db.scalars(
            select(Card).options(load_only(Card.id, Card.name, Card.is_deleted, Card.platform_support))
            .where(Card.is_deleted.is_(False))
            .order_by(Card.avatar_path.is_(None), Card.created_at)
        ):
            by_name.setdefault(candidate.name.strip().lower(), candidate)
    for rc in payload.cards:
        reported_remote_ids.add(rc.remote_id)
        mapping = by_remote.get(rc.remote_id)
        card = db.get(Card, rc.card_id) if rc.card_id else None
        if card is None:
            card = mapping.card if mapping else by_name.get(rc.name.strip().lower())

        if card is not None and card.is_deleted and mapping is not None:
            continue
        if card is None or card.is_deleted:
            unmatched.append(rc.remote_id)
            continue

        if mapping is None or mapping.card_id != card.id:
            mapping = _upsert_mapping(db, card.id, target.id, rc.remote_id)
        mapping.remote_name = rc.name
        _upgrade_platform_support(card, payload.target_type)
        matched_card_ids.add(card.id)
        matched_count += 1
        current = tag_cache.get(card.id, set())
        missing = [t for t in rc.tags if known_tags.get(t.strip().lower()) not in current]
        tags_synced_count += _sync_tags_for_card(
            db, card.id, missing, source="st_import", tag_cache=tag_cache
        )

    if payload.is_full_snapshot:
        target.inventory_at = now
        pending_deploy_ids = {
            cmd.card_id
            for cmd in db.execute(
                select(SyncCommand).where(
                    SyncCommand.target_id == target.id,
                    SyncCommand.action == "deploy",
                    SyncCommand.status == "pending",
                    SyncCommand.card_id.is_not(None),
                )
            )
            .scalars()
            .all()
            if cmd.card_id
        }
        _reconcile_stale_mappings(
            db,
            target.id,
            matched_card_ids,
            keep_remote_ids=reported_remote_ids,
            protected_card_ids=pending_deploy_ids,
        )
        reconcile_platform_cards(db)

    db.commit()
    return ExternalReportResponse(
        matched_count=matched_count,
        tags_synced_count=tags_synced_count,
        unmatched_remote_ids=unmatched,
    )


def external_list_pending_commands(
    db: Session,
    target_type: SyncTargetType,
) -> list[SyncCommandItem]:
    targets = ensure_default_targets(db)
    target = targets[target_type]
    now = _utcnow()
    last_sync_utc = _as_utc(target.last_sync_at)
    if (
        target.status != "online"
        or last_sync_utc is None
        or (now - last_sync_utc) >= timedelta(seconds=15)
    ):
        target.status = "online"
        target.last_sync_at = now
        db.commit()

    commands = (
        db.execute(
            select(SyncCommand)
            .where(SyncCommand.target_id == target.id, SyncCommand.status == "pending")
            .order_by(SyncCommand.created_at.asc())
        )
        .scalars()
        .all()
    )

    card_ids = list({cmd.card_id for cmd in commands if cmd.card_id})
    cards_by_id: dict[str, Card] = {}
    if card_ids:
        loaded_cards = (
            db.execute(
                select(Card)
                .options(load_only(Card.id, Card.name), selectinload(Card.card_tags).selectinload(CardTag.tag))
                .where(Card.id.in_(card_ids))
            )
            .scalars()
            .all()
        )
        cards_by_id = {c.id: c for c in loaded_cards}

    items: list[SyncCommandItem] = []
    for cmd in commands:
        card_name = ""
        tags: list[str] = []
        dl_png: str | None = None
        dl_json: str | None = None
        if cmd.card_id:
            card = cards_by_id.get(cmd.card_id)
            if card is not None:
                card_name = card.name
                tags = [ct.tag.name for ct in card.card_tags if ct.tag is not None]
                if cmd.action == "deploy":
                    dl_png = f"/api/sync/external/cards/{card.id}/download?format=png"
                    dl_json = f"/api/sync/external/cards/{card.id}/download?format=json"
        items.append(
            SyncCommandItem(
                id=cmd.id,
                target_type=target_type,
                card_id=cmd.card_id,
                action=cmd.action,
                remote_id=cmd.remote_id,
                status=cmd.status,
                card_name=card_name,
                tags=tags,
                download_png_url=dl_png,
                download_json_url=dl_json,
                created_at=cmd.created_at,
            )
        )
    return items


def external_ack_command(
    db: Session,
    command_id: str,
    payload: SyncCommandAckRequest,
) -> bool:
    cmd = db.get(SyncCommand, command_id)
    if cmd is None:
        return False

    now = _utcnow()
    cmd.status = payload.status
    cmd.error_message = payload.error_message
    cmd.completed_at = now

    target = db.get(SyncTarget, cmd.target_id)
    if target is not None:
        target.status = "online"
        target.last_sync_at = now

    if payload.status == "completed" and cmd.action == "deploy" and cmd.card_id:
        remote_id = (payload.remote_id or cmd.remote_id or cmd.card_id).strip()
        _upsert_mapping(db, cmd.card_id, cmd.target_id, remote_id)
        card = db.get(Card, cmd.card_id)
        if card and target:
            _upgrade_platform_support(card, target.type)
    elif cmd.card_id and ((cmd.action == "remove" and payload.status == "completed")
                          or (cmd.action == "deploy" and payload.status == "failed")):
        expected = cmd.remote_id if cmd.action == "remove" else f"pending:{cmd.card_id}"
        for mapping in db.scalars(select(SyncMapping).where(
            SyncMapping.target_id == cmd.target_id, SyncMapping.card_id == cmd.card_id,
            SyncMapping.remote_id == expected,
        )):
            db.delete(mapping)

    db.commit()
    return True


def external_push_card(
    db: Session,
    settings: Settings,
    *,
    target_type: SyncTargetType,
    filename: str,
    raw_bytes: bytes,
    remote_id: str,
    extra_tags: list[str],
) -> dict[str, Any]:
    targets = ensure_default_targets(db)
    target = targets[target_type]
    now = _utcnow()
    target.status = "online"
    target.last_sync_at = now

    # Check if already mapped by remote_id
    if remote_id:
        existing_map = (
            db.execute(
                select(SyncMapping).where(
                    SyncMapping.target_id == target.id,
                    SyncMapping.remote_id == remote_id,
                )
            )
            .scalars()
            .first()
        )
        if existing_map is not None:
            card = db.get(Card, existing_map.card_id)
            if card is not None and not card.is_deleted:
                existing_map.synced_at = now
                _upgrade_platform_support(card, target_type)
                _sync_tags_for_card(db, card.id, extra_tags, source="st_import")
                if not _card_has_avatar_file(settings, card):
                    _attach_avatar_if_missing(db, settings, card.id, raw_bytes)
                db.commit()
                return {
                    "imported": False,
                    "matched": True,
                    "deduplicated": True,
                    "card_id": card.id,
                    "name": card.name,
                }

    # Deduplicate against existing non-deleted cards by file MD5, content hash, or body hash
    try:
        parsed = parse_card_file(filename, raw_bytes)
    except CardParseError as exc:
        raise ValueError(str(exc)) from exc

    dup_card = find_duplicate(
        db,
        file_md5=compute_file_md5(raw_bytes),
        content_hash=compute_content_hash(parsed.card_data),
        body_hash=compute_body_hash(parsed.card_data),
    )
    if dup_card is None:
        dup_card = find_cross_platform_card(db, target_type, parsed.name, parsed.card_data)
    if dup_card is not None:
        _upsert_mapping(db, dup_card.id, target.id, remote_id or dup_card.id).remote_name = parsed.name
        _upgrade_platform_support(dup_card, target_type)
        _sync_tags_for_card(
            db, dup_card.id, [*parsed.tags, *extra_tags], source="st_import"
        )
        if parsed.is_png and not _card_has_avatar_file(settings, dup_card):
            _attach_avatar_if_missing(db, settings, dup_card.id, raw_bytes)
        db.commit()
        return {
            "imported": False,
            "matched": True,
            "deduplicated": True,
            "card_id": dup_card.id,
            "name": dup_card.name,
        }

    imp = import_card_file(
        db,
        settings,
        filename,
        raw_bytes,
        sync_import=True,
        platform_support=target_type,
        extra_tags=extra_tags,
    )
    if not imp.success or imp.card is None:
        raise ValueError(imp.error or "Failed to import card")

    _upsert_mapping(db, imp.card.id, target.id, remote_id or imp.card.id)
    db.commit()
    return {
        "imported": not imp.duplicate,
        "matched": imp.duplicate,
        "deduplicated": imp.duplicate,
        "card_id": imp.card.id,
        "name": imp.card.name,
    }


def sync_st_directory(db: Session, settings: Settings, paths: set[Path] | None = None) -> SyncPullResponse:
    """Use a complete directory listing only for startup, deletes and explicit checks."""
    folder = settings.st_characters_dir
    assert folder is not None
    with _ST_DIRECTORY_LOCK:
        target = ensure_default_targets(db)["sillytavern"]
        full = paths is None
        try:
            if full:
                paths = set(folder.iterdir())
            files = {p.name: p for p in paths if p.suffix.lower() == ".png" and not p.is_symlink()}
        except OSError:
            target.status = "error"
            db.commit()
            return SyncPullResponse(target_type="sillytavern", mode="direct",
                                    message="拉取失败：酒馆目录不可用，保留上次记录")

        known = set(db.scalars(select(SyncMapping.remote_id).where(SyncMapping.target_id == target.id)))
        imported = failed = removed = 0
        for name in sorted(files.keys() - known):
            try:
                result = external_push_card(db, settings, target_type="sillytavern", filename=name,
                                            raw_bytes=files[name].read_bytes(), remote_id=name, extra_tags=[])
                imported += int(result["imported"])
            except (OSError, ValueError):
                db.rollback()
                failed += 1
        if full:
            removed = _reconcile_stale_mappings(db, target.id, set(), keep_remote_ids=set(files))
            reconcile_platform_cards(db)
            target.inventory_at = _utcnow()
        target.status = "error" if failed else "online"
        target.last_sync_at = _utcnow()
        db.commit()
        return SyncPullResponse(
            target_type="sillytavern", mode="direct", imported_count=imported,
            matched_count=len(files) - imported - failed, removed_count=removed,
            message=f"酒馆目录核对完成，新增 {imported} 张，移除过期部署记录 {removed} 条，读取失败 {failed} 张",
        )
