from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.schemas import (
    CardVersionDetail,
    CardVersionItem,
    CreateVersionRequest,
    RestoreVersionResponse,
)
from app.services.version_service import (
    create_manual_version,
    delete_version,
    get_version_avatar_path,
    get_version_detail,
    list_versions,
    restore_version,
)

router = APIRouter(prefix="/cards/{card_id}/versions", tags=["versions"])


@router.get("", response_model=list[CardVersionItem])
def get_card_versions(card_id: str, db: Session = Depends(get_db)) -> list[CardVersionItem]:
    items = list_versions(db, card_id)
    if items is None:
        raise HTTPException(status_code=404, detail="Character card not found")
    return items


@router.post("", response_model=CardVersionItem, status_code=201)
def create_card_version(
    card_id: str,
    payload: CreateVersionRequest,
    db: Session = Depends(get_db),
) -> CardVersionItem:
    item = create_manual_version(db, card_id, note=payload.note)
    if item is None:
        raise HTTPException(status_code=404, detail="Character card not found")
    return item


@router.get("/{version_id}", response_model=CardVersionDetail)
def read_card_version(
    card_id: str,
    version_id: str,
    db: Session = Depends(get_db),
) -> CardVersionDetail:
    detail = get_version_detail(db, card_id, version_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="Version snapshot not found")
    return detail


@router.get("/{version_id}/avatar")
def read_version_avatar(
    card_id: str,
    version_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> FileResponse:
    avatar = get_version_avatar_path(db, request.app.state.settings, card_id, version_id)
    if avatar is None:
        raise HTTPException(status_code=404, detail="Version avatar not found")
    return FileResponse(path=avatar, media_type="image/png")


@router.post("/{version_id}/restore", response_model=RestoreVersionResponse)
def restore_card_version(
    card_id: str,
    version_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> RestoreVersionResponse:
    res = restore_version(db, request.app.state.settings, card_id, version_id)
    if res is None:
        raise HTTPException(status_code=404, detail="Character card or version snapshot not found")
    return res


@router.delete("/{version_id}")
def delete_card_version(
    card_id: str,
    version_id: str,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    deleted = delete_version(db, request.app.state.settings, card_id, version_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Version snapshot not found")
    return {"deleted": True}
