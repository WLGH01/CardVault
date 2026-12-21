from __future__ import annotations

import tempfile
from pathlib import Path

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from app.schemas import BackupHistoryItem, BackupInspectResponse, BackupRestoreResponse
from app.services.backup_service import (
    BackupError,
    create_backup_archive,
    inspect_backup_archive,
    list_backup_history,
    resolve_backup_history_path,
    restore_backup_archive,
)

router = APIRouter(prefix="/backup", tags=["backup"])


@router.get("/export")
def export_full_backup(request: Request) -> FileResponse:
    settings = request.app.state.settings
    tmp = tempfile.TemporaryDirectory(dir=settings.exports_dir)
    path = Path(tmp.name) / "backup.cvbak"
    try:
        filename, _ = create_backup_archive(settings, path)
    except BackupError as exc:
        tmp.cleanup()
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    except Exception:
        tmp.cleanup()
        raise
    return FileResponse(
        path=path,
        filename=filename,
        media_type="application/zip",
        background=BackgroundTask(tmp.cleanup),
    )


@router.post("/inspect", response_model=BackupInspectResponse)
def inspect_backup(file: UploadFile = File(...)) -> BackupInspectResponse:
    return inspect_backup_archive(file.file)


@router.post("/restore", response_model=BackupRestoreResponse)
def restore_backup(
    request: Request,
    file: UploadFile = File(...),
) -> BackupRestoreResponse:
    try:
        return restore_backup_archive(request.app.state.settings, file.file)
    except BackupError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/history", response_model=list[BackupHistoryItem])
def get_backup_history(request: Request) -> list[BackupHistoryItem]:
    return list_backup_history(request.app.state.settings)


@router.get("/history/{filename}")
def download_backup_history_file(filename: str, request: Request) -> FileResponse:
    path = resolve_backup_history_path(request.app.state.settings, filename)
    if path is None:
        raise HTTPException(status_code=404, detail="Backup file not found")
    return FileResponse(path=path, media_type="application/zip", filename=path.name)


@router.delete("/history/{filename}")
def delete_backup_history_file(filename: str, request: Request) -> dict[str, bool]:
    path = resolve_backup_history_path(request.app.state.settings, filename)
    if path is None:
        raise HTTPException(status_code=404, detail="Backup file not found")
    path.unlink(missing_ok=True)
    return {"deleted": True}
