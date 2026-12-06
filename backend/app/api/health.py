from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.db.database import get_db

router = APIRouter(tags=["health"])


@router.get("/health")
def health_check(db: Session = Depends(get_db)) -> dict[str, object]:
    journal_mode = db.execute(text("PRAGMA journal_mode;")).scalar_one()
    return {
        "status": "ok",
        "database": "connected",
        "wal": str(journal_mode).lower() == "wal",
        "journal_mode": journal_mode,
    }
