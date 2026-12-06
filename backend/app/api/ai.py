from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db.database import get_db
from app.schemas import (
    AIApplyRequest,
    AIApplyResponse,
    AIAssistRequest,
    AIAssistResponse,
    AIConfigCreate,
    AIConfigItem,
    AIConfigUpdate,
    AIModelsFetchRequest,
    AIModelsResponse,
    AITestResponse,
)
from app.services.ai_service import (
    AIEditError,
    apply_ai_changes,
    check_ai_connection,
    create_ai_config,
    delete_ai_config,
    fetch_models_for_request,
    list_ai_configs,
    run_ai_assist,
    update_ai_config,
)

router = APIRouter(prefix="/ai", tags=["ai"])


@router.get("/configs", response_model=list[AIConfigItem])
def get_ai_configs(db: Session = Depends(get_db)) -> list[AIConfigItem]:
    return list_ai_configs(db)


@router.post("/configs", response_model=AIConfigItem, status_code=201)
def add_ai_config(payload: AIConfigCreate, db: Session = Depends(get_db)) -> AIConfigItem:
    return create_ai_config(db, payload)


@router.put("/configs/{config_id}", response_model=AIConfigItem)
def edit_ai_config(
    config_id: str,
    payload: AIConfigUpdate,
    db: Session = Depends(get_db),
) -> AIConfigItem:
    updated = update_ai_config(db, config_id, payload)
    if updated is None:
        raise HTTPException(status_code=404, detail="AI configuration not found")
    return updated


@router.delete("/configs/{config_id}")
def remove_ai_config(config_id: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    if not delete_ai_config(db, config_id):
        raise HTTPException(status_code=404, detail="AI configuration not found")
    return {"deleted": True}


@router.post("/models/fetch", response_model=AIModelsResponse)
def fetch_ai_models(
    payload: AIModelsFetchRequest,
    db: Session = Depends(get_db),
) -> AIModelsResponse:
    try:
        return fetch_models_for_request(db, payload)
    except AIEditError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/configs/{config_id}/test", response_model=AITestResponse)
def test_ai_config(config_id: str, db: Session = Depends(get_db)) -> AITestResponse:
    res = check_ai_connection(db, config_id)
    if res is None:
        raise HTTPException(status_code=404, detail="AI configuration not found")
    return res


@router.post("/assist", response_model=AIAssistResponse)
def ai_assist(payload: AIAssistRequest, db: Session = Depends(get_db)) -> AIAssistResponse:
    try:
        return run_ai_assist(db, payload)
    except AIEditError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/apply", response_model=AIApplyResponse)
def ai_apply(payload: AIApplyRequest, db: Session = Depends(get_db)) -> AIApplyResponse:
    res = apply_ai_changes(db, payload)
    if res is None:
        raise HTTPException(status_code=404, detail="Character card not found")
    return res
