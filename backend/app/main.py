from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config as AlembicConfig
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.api import ai, backup, cards, dashboard, gacha, health, presets, sync, tags, trash, versions
from app.core.config import BACKEND_DIR, Settings, ensure_data_dirs, get_settings, resolve_api_key
from app.db import models  # noqa: F401
from app.db.database import Base, init_engine
from app.services.background_sync import background_sync, card_notifications


def _run_migrations(settings: Settings) -> None:
    alembic_ini = BACKEND_DIR / "alembic.ini"
    if alembic_ini.exists():
        cfg = AlembicConfig(str(alembic_ini))
        cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
        cfg.set_main_option("sqlalchemy.url", f"sqlite:///{settings.db_path}")
        command.upgrade(cfg, "head")
    else:
        Base.metadata.create_all(bind=init_engine(settings.data_dir))


def create_app(custom_settings: Settings | None = None) -> FastAPI:
    settings = custom_settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        ensure_data_dirs(settings)
        resolve_api_key(settings)
        engine = init_engine(settings.data_dir)
        _run_migrations(settings)
        # Ensure metadata consistency even when using a custom in-flight schema
        Base.metadata.create_all(bind=engine)
        app.state.settings = settings
        async with background_sync(settings) as reload_sync, card_notifications() as subscribers:
            app.state.card_subscribers, app.state.command_subscribers = subscribers
            app.state.reload_sync = reload_sync
            yield

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        lifespan=lifespan,
    )
    app.state.settings = settings

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(GZipMiddleware, minimum_size=1000)

    app.include_router(health.router, prefix="/api")
    app.include_router(dashboard.router, prefix="/api")
    app.include_router(cards.router, prefix="/api")
    app.include_router(versions.router, prefix="/api")
    app.include_router(trash.router, prefix="/api")
    app.include_router(tags.router, prefix="/api")
    app.include_router(presets.router, prefix="/api")
    app.include_router(gacha.router, prefix="/api")
    app.include_router(backup.router, prefix="/api")
    app.include_router(sync.router, prefix="/api")
    app.include_router(ai.router, prefix="/api")

    static_dir = Path(settings.static_dir)
    if static_dir.exists() and (static_dir / "index.html").exists():
        assets_dir = static_dir / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        def serve_spa(full_path: str) -> FileResponse:
            if full_path.startswith("api/") or full_path == "api":
                raise HTTPException(status_code=404, detail="API route not found")
            candidate = (static_dir / full_path).resolve()
            if full_path and candidate.is_file() and str(candidate).startswith(str(static_dir.resolve())):
                return FileResponse(candidate)
            return FileResponse(static_dir / "index.html")

    return app


app = create_app()
