from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.schemas import GachaDrawRequest, GachaDrawResponse
from app.services.gacha_service import draw_gacha_cards

router = APIRouter(prefix="/gacha", tags=["gacha"])


@router.post("/draw", response_model=GachaDrawResponse)
def draw_cards(
    payload: GachaDrawRequest,
    db: Session = Depends(get_db),
) -> GachaDrawResponse:
    return draw_gacha_cards(db, payload)
