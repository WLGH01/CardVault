from __future__ import annotations

import asyncio
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.db.models import Card
from app.schemas import (
    BatchActionResponse,
    BatchImportResponse,
    CardContentUpdate,
    CardDetail,
    CardIdsRequest,
    CardListResponse,
    CardUpdate,
)
from app.services.card_service import (
    export_card_bytes,
    get_avatar_path,
    get_card_detail,
    get_or_create_avatar_thumb,
    import_card_file,
    list_cards,
    replace_card_avatar,
    save_card_content,
    soft_delete_cards,
    update_card,
)
from app.services.png_card import CardParseError

router = APIRouter(prefix="/cards", tags=["cards"])


@router.get("", response_model=CardListResponse)
def list_vault_cards(
    platform_support: str = Query(default="all"),
    deployed_to: str = Query(default="all"),
    tags: list[str] | None = Query(default=None),
    tag_mode: str = Query(default="and", pattern="^(and|or)$"),
    min_rating: float | None = Query(default=None, ge=0.0, le=5.0),
    max_rating: float | None = Query(default=None, ge=0.0, le=5.0),
    q: str = Query(default=""),
    sort_by: str = Query(default="updated_at", pattern="^(updated_at|created_at|rating|name)$"),
    sort_order: str = Query(default="desc", pattern="^(asc|desc)$"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=40, ge=1, le=200),
    db: Session = Depends(get_db),
) -> CardListResponse:
    return list_cards(
        db,
        is_deleted=False,
        platform_support=platform_support,
        deployed_to=deployed_to,
        tags=tags,
        tag_mode=tag_mode,
        min_rating=min_rating,
        max_rating=max_rating,
        q=q,
        sort_by=sort_by,
        sort_order=sort_order,
        page=page,
        page_size=page_size,
    )


@router.post("/import", response_model=BatchImportResponse)
def import_cards(
    request: Request,
    files: list[UploadFile] = File(...),
    platform_support: str = Form(default="both"),
    extra_tags: str = Form(default=""),
    db: Session = Depends(get_db),
) -> BatchImportResponse:
    parsed_extra_tags = [t.strip() for t in extra_tags.split(",") if t.strip()]
    results = []
    imported_count = 0
    failed_count = 0

    for upload in files:
        raw_bytes = upload.file.read()
        res = import_card_file(
            db,
            request.app.state.settings,
            upload.filename or "unknown",
            raw_bytes,
            platform_support=platform_support,
            extra_tags=parsed_extra_tags,
        )
        results.append(res)
        if res.duplicate:
            continue
        if res.success:
            imported_count += 1
        else:
            failed_count += 1

    return BatchImportResponse(
        duplicate_count=sum(r.duplicate for r in results),
        imported_count=imported_count,
        failed_count=failed_count,
        results=results,
    )


@router.get("/events")
async def card_events(request: Request):
    async def stream():
        signal = asyncio.Event()
        subscribers = request.app.state.card_subscribers
        subscribers.add(signal)
        try:
            yield ": ready\n\n"
            while True:
                try:
                    await asyncio.wait_for(signal.wait(), 25)
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
                    continue
                await asyncio.sleep(0.8)
                signal.clear()
                yield "data: changed\n\n"
        finally:
            subscribers.discard(signal)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"})


@router.get("/revision")
def card_revision(db: Session = Depends(get_db)) -> dict[str, str]:
    latest = db.scalar(select(func.max(Card.updated_at)))
    return {"revision": latest.isoformat() if latest else ""}


@router.get("/{card_id}", response_model=CardDetail)
def read_card(card_id: str, db: Session = Depends(get_db)) -> CardDetail:
    detail = get_card_detail(db, card_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="Character card not found")
    return detail


@router.patch("/{card_id}", response_model=CardDetail)
def patch_card(
    card_id: str,
    payload: CardUpdate,
    db: Session = Depends(get_db),
) -> CardDetail:
    detail = update_card(db, card_id, payload)
    if detail is None:
        raise HTTPException(status_code=404, detail="Character card not found")
    return detail


@router.put("/{card_id}/content", response_model=CardDetail)
def put_card_content(
    card_id: str,
    payload: CardContentUpdate,
    db: Session = Depends(get_db),
) -> CardDetail:
    detail = save_card_content(db, card_id, payload)
    if detail is None:
        raise HTTPException(status_code=404, detail="Character card not found")
    return detail


@router.post("/{card_id}/avatar", response_model=CardDetail)
async def upload_card_avatar(
    card_id: str,
    request: Request,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> CardDetail:
    raw_bytes = await file.read()
    try:
        detail = replace_card_avatar(db, request.app.state.settings, card_id, raw_bytes)
    except CardParseError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if detail is None:
        raise HTTPException(status_code=404, detail="Character card not found")
    return detail


@router.delete("/{card_id}", response_model=BatchActionResponse)
def delete_single_card(card_id: str, db: Session = Depends(get_db)) -> BatchActionResponse:
    affected, skipped = soft_delete_cards(db, [card_id])
    if affected == 0:
        raise HTTPException(status_code=404, detail="Character card not found or already in trash")
    return BatchActionResponse(affected_count=affected, skipped_ids=skipped)


@router.post("/batch-delete", response_model=BatchActionResponse)
def batch_delete_cards(
    payload: CardIdsRequest,
    db: Session = Depends(get_db),
) -> BatchActionResponse:
    affected, skipped = soft_delete_cards(db, payload.card_ids)
    return BatchActionResponse(affected_count=affected, skipped_ids=skipped)


@router.get("/{card_id}/avatar")
def get_card_avatar(
    card_id: str,
    request: Request,
    thumb: bool = Query(default=False),
    w: int = Query(default=480, ge=120, le=1200),
    v: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> FileResponse:
    headers = {
        "Cache-Control": "public, max-age=31536000, immutable" if v else "public, max-age=3600"
    }
    if thumb:
        thumb_res = get_or_create_avatar_thumb(
            db,
            request.app.state.settings,
            card_id,
            width=w,
        )
        if thumb_res is None:
            raise HTTPException(status_code=404, detail="Avatar not found")
        thumb_path, media_type = thumb_res
        return FileResponse(path=thumb_path, media_type=media_type, headers=headers)

    avatar = get_avatar_path(db, request.app.state.settings, card_id)
    if avatar is None:
        raise HTTPException(status_code=404, detail="Avatar not found")
    return FileResponse(path=avatar, media_type="image/png", headers=headers)


@router.get("/{card_id}/export")
def export_card(
    card_id: str,
    request: Request,
    format: str = Query(default="png", pattern="^(png|json)$"),
    db: Session = Depends(get_db),
) -> Response:
    exported = export_card_bytes(db, request.app.state.settings, card_id, fmt=format)
    if exported is None:
        raise HTTPException(status_code=404, detail="Character card not found")
    data, filename, media_type = exported
    encoded_filename = quote(filename)
    return Response(
        content=data,
        media_type=media_type,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{encoded_filename}",
        },
    )
