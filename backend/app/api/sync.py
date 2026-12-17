from __future__ import annotations

from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.api.events import change_stream
from app.core.security import verify_api_key
from app.db.database import get_db
from app.schemas import (
    ExternalReportRequest,
    ExternalReportResponse,
    SyncAutoResponse,
    SyncCommandAckRequest,
    SyncCommandItem,
    SyncDeployRequest,
    SyncDeployResponse,
    SyncOverviewResponse,
    SyncPullResponse,
    SyncRemoveRequest,
    SyncRemoveResponse,
    SyncTargetConfig,
    SyncTargetType,
    SyncTargetUpdate,
    SyncTestResponse,
)
from app.services.card_service import export_card_bytes
from app.services.sync_service import (
    auto_sync_targets,
    deploy_cards_to_target,
    external_ack_command,
    external_list_pending_commands,
    external_ping,
    external_push_card,
    external_report_cards,
    get_sync_overview,
    pull_from_target,
    remove_cards_from_target,
    rotate_api_key,
    test_target_connection,
    update_sync_target,
)

router = APIRouter(prefix="/sync", tags=["sync"])


@router.get("/overview", response_model=SyncOverviewResponse)
def read_sync_overview(request: Request, db: Session = Depends(get_db)) -> SyncOverviewResponse:
    return get_sync_overview(db, request.app.state.settings)


@router.post("/api-key/rotate")
def rotate_sync_api_key(request: Request) -> dict[str, str]:
    new_key = rotate_api_key(request.app.state.settings)
    return {"api_key": new_key}


@router.put("/targets/{target_type}", response_model=SyncTargetConfig)
def configure_sync_target(
    request: Request,
    target_type: SyncTargetType,
    payload: SyncTargetUpdate,
    db: Session = Depends(get_db),
) -> SyncTargetConfig:
    result = update_sync_target(db, target_type, payload)
    if target_type == "rphub":
        request.app.state.reload_sync()
    return result


@router.post("/targets/{target_type}/test", response_model=SyncTestResponse)
def test_sync_target(
    target_type: SyncTargetType,
    db: Session = Depends(get_db),
) -> SyncTestResponse:
    return test_target_connection(db, target_type)


@router.post("/deploy", response_model=SyncDeployResponse)
def deploy_cards(
    request: Request,
    payload: SyncDeployRequest,
    db: Session = Depends(get_db),
) -> SyncDeployResponse:
    return deploy_cards_to_target(
        db,
        request.app.state.settings,
        payload.target_type,
        payload.card_ids,
    )


@router.post("/remove", response_model=SyncRemoveResponse)
def remove_deployed_cards(
    payload: SyncRemoveRequest,
    db: Session = Depends(get_db),
) -> SyncRemoveResponse:
    try:
        return remove_cards_from_target(
            db, payload.target_type, payload.card_ids, also_trash=payload.also_trash,
        )
    except ValueError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/pull/{target_type}", response_model=SyncPullResponse)
def trigger_pull_from_target(
    target_type: SyncTargetType,
    request: Request,
    db: Session = Depends(get_db),
) -> SyncPullResponse:
    return pull_from_target(db, request.app.state.settings, target_type)


@router.post("/auto-sync", response_model=SyncAutoResponse)
def trigger_auto_sync(
    request: Request,
    force_st: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> SyncAutoResponse:
    return auto_sync_targets(db, request.app.state.settings, force_st=force_st)


# --- External Client Endpoints (X-API-Key Protected) ---


@router.get("/external/ping", dependencies=[Depends(verify_api_key)])
def external_client_ping(
    target: SyncTargetType = Query(default="sillytavern"),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    return external_ping(db, target)


@router.post(
    "/external/report",
    response_model=ExternalReportResponse,
    dependencies=[Depends(verify_api_key)],
)
def external_client_report(
    payload: ExternalReportRequest,
    db: Session = Depends(get_db),
) -> ExternalReportResponse:
    return external_report_cards(db, payload)


@router.post("/external/push-card", dependencies=[Depends(verify_api_key)])
def external_client_push_card(
    request: Request,
    file: UploadFile = File(...),
    target_type: SyncTargetType = Form(default="sillytavern"),
    remote_id: str = Form(default=""),
    tags: str = Form(default=""),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    raw_bytes = file.file.read()
    parsed_tags = [t.strip() for t in tags.split(",") if t.strip()]
    try:
        return external_push_card(
            db,
            request.app.state.settings,
            target_type=target_type,
            filename=file.filename or "card.png",
            raw_bytes=raw_bytes,
            remote_id=remote_id,
            extra_tags=parsed_tags,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/external/events", dependencies=[Depends(verify_api_key)])
async def external_events(request: Request):
    return change_stream(request.app.state.command_subscribers)


@router.get(
    "/external/commands",
    response_model=list[SyncCommandItem],
    dependencies=[Depends(verify_api_key)],
)
def external_get_commands(
    target: SyncTargetType = Query(default="sillytavern"),
    db: Session = Depends(get_db),
) -> list[SyncCommandItem]:
    return external_list_pending_commands(db, target)


@router.post("/external/commands/{command_id}/ack", dependencies=[Depends(verify_api_key)])
def external_ack(
    command_id: str,
    payload: SyncCommandAckRequest,
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    ok = external_ack_command(db, command_id, payload)
    if not ok:
        raise HTTPException(status_code=404, detail="Sync command not found")
    return {"acknowledged": True}


@router.get("/external/cards/{card_id}/download", dependencies=[Depends(verify_api_key)])
def external_download_card(
    card_id: str,
    request: Request,
    format: str = Query(default="png", pattern="^(png|json)$"),
    db: Session = Depends(get_db),
) -> Response:
    exported = export_card_bytes(db, request.app.state.settings, card_id, fmt=format)
    if exported is None:
        raise HTTPException(status_code=404, detail="Character card not found")
    data, filename, media_type = exported
    encoded = quote(filename)
    return Response(
        content=data,
        media_type=media_type,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded}"},
    )
