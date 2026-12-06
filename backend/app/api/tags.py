from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.db.models import Card, CardTag, Tag
from app.schemas import TagCreate, TagItem, TagUpdate

router = APIRouter(prefix="/tags", tags=["tags"])


def _count_tag_cards(db: Session, tag_id: int) -> int:
    return db.execute(
        select(func.count(CardTag.card_id))
        .join(Card, Card.id == CardTag.card_id)
        .where(CardTag.tag_id == tag_id, Card.is_deleted.is_(False))
    ).scalar_one()


@router.get("", response_model=list[TagItem])
def list_tags(db: Session = Depends(get_db)) -> list[TagItem]:
    rows = db.execute(
        select(
            Tag.id,
            Tag.name,
            Tag.color,
            func.count(Card.id).label("card_count"),
        )
        .outerjoin(CardTag, CardTag.tag_id == Tag.id)
        .outerjoin(Card, (Card.id == CardTag.card_id) & (Card.is_deleted.is_(False)))
        .group_by(Tag.id)
        .order_by(func.count(Card.id).desc(), func.lower(Tag.name).asc())
    ).all()
    return [
        TagItem(id=r.id, name=r.name, color=r.color, source="manual", card_count=r.card_count)
        for r in rows
    ]


@router.post("", response_model=TagItem, status_code=201)
def create_tag(payload: TagCreate, db: Session = Depends(get_db)) -> TagItem:
    cleaned = payload.name.strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="Tag name cannot be empty")
    existing = db.execute(
        select(Tag).where(func.lower(Tag.name) == cleaned.lower())
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(status_code=409, detail="Tag already exists")
    tag = Tag(name=cleaned, color=payload.color)
    db.add(tag)
    db.commit()
    db.refresh(tag)
    return TagItem(id=tag.id, name=tag.name, color=tag.color, source="manual", card_count=0)


@router.patch("/{tag_id}", response_model=TagItem)
def update_tag(tag_id: int, payload: TagUpdate, db: Session = Depends(get_db)) -> TagItem:
    tag = db.get(Tag, tag_id)
    if tag is None:
        raise HTTPException(status_code=404, detail="Tag not found")
    if payload.name is not None:
        cleaned = payload.name.strip()
        if not cleaned:
            raise HTTPException(status_code=400, detail="Tag name cannot be empty")
        conflict = db.execute(
            select(Tag).where(func.lower(Tag.name) == cleaned.lower(), Tag.id != tag_id)
        ).scalar_one_or_none()
        if conflict is not None:
            raise HTTPException(status_code=409, detail="Another tag with this name already exists")
        tag.name = cleaned
    if payload.color is not None:
        tag.color = payload.color
    db.commit()
    db.refresh(tag)
    return TagItem(
        id=tag.id,
        name=tag.name,
        color=tag.color,
        source="manual",
        card_count=_count_tag_cards(db, tag.id),
    )


@router.delete("/{tag_id}")
def delete_tag(tag_id: int, db: Session = Depends(get_db)) -> dict[str, bool]:
    tag = db.get(Tag, tag_id)
    if tag is None:
        raise HTTPException(status_code=404, detail="Tag not found")
    db.delete(tag)
    db.commit()
    return {"deleted": True}
