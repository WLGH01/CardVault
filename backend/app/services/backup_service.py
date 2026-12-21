from __future__ import annotations

import gc
import hashlib
import json
import shutil
import sqlite3
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import BinaryIO

from alembic import command
from alembic.config import Config as AlembicConfig

from app.core.config import BACKEND_DIR, Settings, ensure_data_dirs
from app.db.database import Base, dispose_engine, init_engine
from app.schemas import (
    BackupHistoryItem,
    BackupInspectResponse,
    BackupManifest,
    BackupRestoreResponse,
)


class BackupError(ValueError):
    """Raised when a .cvbak archive is invalid or fails verification."""


def _archive_file(zf: zipfile.ZipFile, path: Path, member: str) -> str:
    digest = hashlib.sha256()
    info = zipfile.ZipInfo.from_file(path, member)
    info.compress_type = zipfile.ZIP_DEFLATED
    with path.open("rb") as src, zf.open(info, "w") as dst:
        while chunk := src.read(256 * 1024):
            digest.update(chunk)
            dst.write(chunk)
    return digest.hexdigest()


def _safe_zip_member(name: str) -> bool:
    if not name or name.startswith("/") or name.startswith("\\"):
        return False
    parts = PurePosixPath(name).parts
    return ".." not in parts


def _export_consistent_sqlite_snapshot(db_path: Path, dest_path: Path) -> None:
    if not db_path.exists():
        raise BackupError("Database file does not exist.")
    src_conn = sqlite3.connect(str(db_path))
    try:
        dst_conn = sqlite3.connect(str(dest_path))
        try:
            src_conn.backup(dst_conn)
        finally:
            dst_conn.close()
    finally:
        src_conn.close()


def _archive_presets_and_counts(snapshot_db: Path, zf: zipfile.ZipFile) -> dict[str, int]:
    conn = sqlite3.connect(str(snapshot_db))
    try:
        counts: dict[str, int] = {}
        for table in ("cards", "card_versions", "tags", "presets", "sync_targets", "ai_configs"):
            try:
                cur = conn.execute(f"SELECT COUNT(*) FROM {table}")
                counts[table] = int(cur.fetchone()[0])
            except sqlite3.Error:
                counts[table] = 0

        if counts["presets"]:
            for pid, content in conn.execute("SELECT id, content FROM presets"):
                try:
                    value = json.loads(content) if isinstance(content, str) else content or {}
                    formatted = json.dumps(value, ensure_ascii=False, indent=2)
                except ValueError:
                    formatted = content
                zf.writestr(f"presets/{pid}.json", formatted.encode("utf-8"))
        return counts
    finally:
        conn.close()


def create_backup_archive(
    settings: Settings,
    output_path: Path,
) -> tuple[str, BackupManifest]:
    ensure_data_dirs(settings)
    now = datetime.now(timezone.utc)
    filename = f"cardvault_backup_{now.strftime('%Y%m%d_%H%M%S')}.cvbak"

    output_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="cv_bak_", dir=output_path.parent) as tmp_dir_str:
        tmp_dir = Path(tmp_dir_str)
        snapshot_db = tmp_dir / "cardvault.db"
        _export_consistent_sqlite_snapshot(settings.db_path, snapshot_db)

        avatar_files: dict[str, str] = {}
        archive = tmp_dir / filename
        with zipfile.ZipFile(archive, mode="w", compression=zipfile.ZIP_DEFLATED) as zf:
            db_sha256 = _archive_file(zf, snapshot_db, "database/cardvault.db")

            if settings.avatars_dir.exists():
                for file_path in sorted(settings.avatars_dir.iterdir()):
                    if file_path.is_file():
                        avatar_files[file_path.name] = _archive_file(
                            zf, file_path, f"cards/avatars/{file_path.name}"
                        )

            counts = _archive_presets_and_counts(snapshot_db, zf)

            manifest = BackupManifest(
                format_version="1.0",
                app_version=settings.app_version,
                created_at=now,
                counts=counts,
                db_sha256=db_sha256,
                avatar_count=len(avatar_files),
                avatar_files=avatar_files,
            )
            zf.writestr("manifest.json", manifest.model_dump_json(indent=2).encode("utf-8"))

        archive.replace(output_path)
        return filename, manifest


def inspect_backup_archive(archive: BinaryIO) -> BackupInspectResponse:
    archive_size = archive.seek(0, 2)
    warnings: list[str] = []
    try:
        zf = zipfile.ZipFile(archive, mode="r")
    except zipfile.BadZipFile as exc:
        return BackupInspectResponse(
            valid=False,
            archive_size=archive_size,
            error=f"无效的 .cvbak 归档文件（非标准 ZIP）: {exc}",
        )

    with zf:
        names = zf.namelist()
        for name in names:
            if not _safe_zip_member(name):
                return BackupInspectResponse(
                    valid=False,
                    archive_size=archive_size,
                    error=f"归档内含不安全路径: {name}",
                )

        if "manifest.json" not in names:
            return BackupInspectResponse(
                valid=False,
                archive_size=archive_size,
                error="归档缺少 manifest.json 清单文件",
            )
        if "database/cardvault.db" not in names:
            return BackupInspectResponse(
                valid=False,
                archive_size=archive_size,
                error="归档缺少 database/cardvault.db 数据库快照",
            )

        try:
            manifest_raw = json.loads(zf.read("manifest.json").decode("utf-8"))
            manifest = BackupManifest.model_validate(manifest_raw)
        except Exception as exc:
            return BackupInspectResponse(
                valid=False,
                archive_size=archive_size,
                error=f"manifest.json 解析失败: {exc}",
            )

        with zf.open("database/cardvault.db") as src:
            header = src.read(16)
            digest = hashlib.sha256(header)
            while chunk := src.read(256 * 1024):
                digest.update(chunk)
        if header != b"SQLite format 3\x00":
            return BackupInspectResponse(
                valid=False,
                archive_size=archive_size,
                error="database/cardvault.db 不是有效的 SQLite 数据库文件",
            )

        actual_db_sha = digest.hexdigest()
        if actual_db_sha != manifest.db_sha256:
            return BackupInspectResponse(
                valid=False,
                archive_size=archive_size,
                error="数据库 SHA-256 校验不匹配，归档可能已损坏或被篡改",
            )

        for fname, expected_hash in manifest.avatar_files.items():
            member_path = f"cards/avatars/{fname}"
            if member_path not in names:
                warnings.append(f"缺少头像文件: {fname}")
                continue
            with zf.open(member_path) as src:
                actual_hash = hashlib.file_digest(src, "sha256").hexdigest()
            if actual_hash != expected_hash:
                return BackupInspectResponse(
                    valid=False,
                    archive_size=archive_size,
                    error=f"头像文件 SHA-256 校验失败: {fname}",
                )

        return BackupInspectResponse(
            valid=True,
            manifest=manifest,
            archive_size=archive_size,
            warnings=warnings,
        )


def _run_alembic_upgrade(settings: Settings) -> None:
    alembic_ini = BACKEND_DIR / "alembic.ini"
    if alembic_ini.exists():
        cfg = AlembicConfig(str(alembic_ini))
        cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
        cfg.set_main_option("sqlalchemy.url", f"sqlite:///{settings.db_path}")
        command.upgrade(cfg, "head")


def restore_backup_archive(settings: Settings, archive: BinaryIO) -> BackupRestoreResponse:
    inspection = inspect_backup_archive(archive)
    if not inspection.valid or inspection.manifest is None:
        raise BackupError(inspection.error or "备份归档校验失败")

    ensure_data_dirs(settings)
    with tempfile.TemporaryDirectory(prefix="cv_restore_") as tmp_dir_str:
        tmp_dir = Path(tmp_dir_str)
        staged_db = tmp_dir / "cardvault.db"
        staged_avatars = tmp_dir / "avatars"
        staged_avatars.mkdir(parents=True, exist_ok=True)

        with zipfile.ZipFile(archive, mode="r") as zf:
            with zf.open("database/cardvault.db") as src, staged_db.open("wb") as dst:
                shutil.copyfileobj(src, dst)
            for member in zf.namelist():
                if member.startswith("cards/avatars/") and not member.endswith("/"):
                    fname = PurePosixPath(member).name
                    if fname:
                        with zf.open(member) as src, (staged_avatars / fname).open("wb") as dst:
                            shutil.copyfileobj(src, dst)

        # Verify staged SQLite opens cleanly and has required core tables
        conn = sqlite3.connect(str(staged_db))
        try:
            tables = {
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
            if "cards" not in tables or "presets" not in tables:
                raise BackupError("备份数据库缺少核心表 (cards/presets)")
        finally:
            conn.close()

        # Auto-backup current data before overwriting (PRD 4.8 & 6.4)
        auto_name = f"auto_pre_restore_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}.cvbak"
        auto_path = settings.backups_dir / auto_name
        if settings.db_path.exists():
            create_backup_archive(settings, output_path=auto_path)

        # Dispose active SQLAlchemy pool to release SQLite file locks before replacing
        dispose_engine()
        gc.collect()

        for sidecar in (
            Path(f"{settings.db_path}-wal"),
            Path(f"{settings.db_path}-shm"),
        ):
            if sidecar.exists():
                sidecar.unlink(missing_ok=True)

        shutil.copy2(staged_db, settings.db_path)

        # Replace avatars directory cleanly without touching backups/ or .api_key
        if settings.avatars_dir.exists():
            shutil.rmtree(settings.avatars_dir, ignore_errors=True)
        settings.avatars_dir.mkdir(parents=True, exist_ok=True)
        for avatar_file in staged_avatars.iterdir():
            if avatar_file.is_file():
                shutil.copy2(avatar_file, settings.avatars_dir / avatar_file.name)

        # Clear stale cached thumbnails so they are regenerated cleanly from restored avatars
        if settings.thumbs_dir.exists():
            shutil.rmtree(settings.thumbs_dir, ignore_errors=True)
        settings.thumbs_dir.mkdir(parents=True, exist_ok=True)

    engine = init_engine(settings.data_dir)
    _run_alembic_upgrade(settings)
    Base.metadata.create_all(bind=engine)

    return BackupRestoreResponse(
        restored=True,
        manifest=inspection.manifest,
        auto_backup_filename=auto_name,
    )


def list_backup_history(settings: Settings) -> list[BackupHistoryItem]:
    ensure_data_dirs(settings)
    items: list[BackupHistoryItem] = []
    for f in settings.backups_dir.glob("*.cvbak"):
        if not f.is_file():
            continue
        stat = f.stat()
        items.append(
            BackupHistoryItem(
                filename=f.name,
                size_bytes=stat.st_size,
                created_at=datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc),
                is_auto_backup=f.name.startswith("auto_pre_restore_"),
            )
        )
    items.sort(key=lambda x: x.created_at, reverse=True)
    return items


def resolve_backup_history_path(settings: Settings, filename: str) -> Path | None:
    if "/" in filename or "\\" in filename or ".." in filename or not filename.endswith(".cvbak"):
        return None
    candidate = (settings.backups_dir / filename).resolve()
    if candidate.parent != settings.backups_dir.resolve() or not candidate.is_file():
        return None
    return candidate
