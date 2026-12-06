from __future__ import annotations

from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.schemas import (
    BatchActionResponse,
    PresetBatchImportResponse,
    PresetDetail,
    PresetIdsRequest,
    PresetListResponse,
    PresetUpdate,
)
from app.services.preset_service import (
    delete_presets,
    export_preset_bytes,
    get_preset_detail,
    import_preset_file,
    list_presets,
    update_preset,
)

router = APIRouter(prefix="/presets", tags=["presets"])


@router.get("", response_model=PresetListResponse)
def list_all_presets(
    platform: str = Query(default="all"),
    category: str = Query(default="all"),
    tag: str = Query(default=""),
    q: str = Query(default=""),
    db: Session = Depends(get_db),
) -> PresetListResponse:
    return list_presets(db, platform=platform, category=category, tag=tag, q=q)


@router.post("/import", response_model=PresetBatchImportResponse)
async def import_presets(
    files: list[UploadFile] = File(...),
    platform: str = Form(default="sillytavern"),
    category: str = Form(default="auto"),
    extra_tags: str = Form(default=""),
    db: Session = Depends(get_db),
) -> PresetBatchImportResponse:
    parsed_tags = [t.strip() for t in extra_tags.split(",") if t.strip()]
    results = []
    imported_count = 0
    failed_count = 0

    for upload in files:
        raw_bytes = await upload.read()
        res = import_preset_file(
            db,
            upload.filename or "preset.json",
            raw_bytes,
            platform=platform,
            category=category,
            extra_tags=parsed_tags,
        )
        results.append(res)
        if res.success:
            imported_count += 1
        else:
            failed_count += 1

    return PresetBatchImportResponse(
        imported_count=imported_count,
        failed_count=failed_count,
        results=results,
    )


@router.get("/{preset_id}", response_model=PresetDetail)
def read_preset(preset_id: str, db: Session = Depends(get_db)) -> PresetDetail:
    detail = get_preset_detail(db, preset_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="Preset not found")
    return detail


@router.patch("/{preset_id}", response_model=PresetDetail)
def patch_preset(
    preset_id: str,
    payload: PresetUpdate,
    db: Session = Depends(get_db),
) -> PresetDetail:
    detail = update_preset(db, preset_id, payload)
    if detail is None:
        raise HTTPException(status_code=404, detail="Preset not found")
    return detail


@router.get("/{preset_id}/export")
def export_preset(preset_id: str, db: Session = Depends(get_db)) -> Response:
    exported = export_preset_bytes(db, preset_id)
    if exported is None:
        raise HTTPException(status_code=404, detail="Preset not found")
    data, filename = exported
    encoded = quote(filename)
    return Response(
        content=data,
        media_type="application/json; charset=utf-8",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded}"},
    )


@router.delete("/{preset_id}", response_model=BatchActionResponse)
def delete_single_preset(preset_id: str, db: Session = Depends(get_db)) -> BatchActionResponse:
    affected, skipped = delete_presets(db, [preset_id])
    if affected == 0:
        raise HTTPException(status_code=404, detail="Preset not found")
    return BatchActionResponse(affected_count=affected, skipped_ids=skipped)


@router.post("/batch-delete", response_model=BatchActionResponse)
def batch_delete_presets(
    payload: PresetIdsRequest,
    db: Session = Depends(get_db),
) -> BatchActionResponse:
    affected, skipped = delete_presets(db, payload.preset_ids)
    return BatchActionResponse(affected_count=affected, skipped_ids=skipped)
