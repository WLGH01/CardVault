from __future__ import annotations

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.db.models import Card
from app.schemas import BatchActionResponse, CardIdsRequest, CardListResponse
from app.services.card_service import (
    empty_trash,
    list_cards,
    permanent_delete_cards,
    restore_cards,
)

router = APIRouter(prefix="/trash", tags=["trash"])


@router.get("/count")
def get_trash_count(db: Session = Depends(get_db)) -> dict[str, int]:
    count = db.execute(
        select(func.count(Card.id)).where(Card.is_deleted.is_(True))
    ).scalar_one()
    return {"trash_count": int(count)}


@router.get("", response_model=CardListResponse)
def list_trashed_cards(
    q: str = Query(default=""),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
) -> CardListResponse:
    return list_cards(
        db,
        is_deleted=True,
        q=q,
        sort_by="updated_at",
        sort_order="desc",
        page=page,
        page_size=page_size,
    )


@router.post("/restore", response_model=BatchActionResponse)
def restore_trashed_cards(
    payload: CardIdsRequest,
    db: Session = Depends(get_db),
) -> BatchActionResponse:
    affected, skipped = restore_cards(db, payload.card_ids)
    return BatchActionResponse(affected_count=affected, skipped_ids=skipped)


@router.post("/permanent-delete", response_model=BatchActionResponse)
def permanently_delete_trashed_cards(
    request: Request,
    payload: CardIdsRequest,
    db: Session = Depends(get_db),
) -> BatchActionResponse:
    affected, skipped = permanent_delete_cards(
        db,
        request.app.state.settings,
        payload.card_ids,
    )
    return BatchActionResponse(affected_count=affected, skipped_ids=skipped)


@router.post("/empty", response_model=BatchActionResponse)
def empty_all_trash(
    request: Request,
    db: Session = Depends(get_db),
) -> BatchActionResponse:
    affected = empty_trash(db, request.app.state.settings)
    return BatchActionResponse(affected_count=affected, skipped_ids=[])
