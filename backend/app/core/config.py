from __future__ import annotations

import secrets
from pathlib import Path
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
PROJECT_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_ignore_empty=True,
        env_prefix="CARDVAULT_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "CardVault"
    app_version: str = "0.1.0"
    data_dir: Path = Field(default_factory=lambda: PROJECT_ROOT / "data")
    static_dir: Path = Field(default_factory=lambda: PROJECT_ROOT / "frontend" / "dist")
    rphub_poll_seconds: int = Field(default=900, ge=0)
    st_characters_dir: Path | None = None
    port: int = 8000
    api_key: str = ""
    cors_origins: List[str] = Field(default_factory=lambda: ["*"])

    @property
    def db_path(self) -> Path:
        return self.data_dir / "cardvault.db"

    @property
    def avatars_dir(self) -> Path:
        return self.data_dir / "avatars"

    @property
    def thumbs_dir(self) -> Path:
        return self.data_dir / "thumbs"

    @property
    def backups_dir(self) -> Path:
        return self.data_dir / "backups"

    @property
    def exports_dir(self) -> Path:
        return self.data_dir / "exports"

    @property
    def api_key_file(self) -> Path:
        return self.data_dir / ".api_key"


def ensure_data_dirs(settings: Settings) -> None:
    """Ensure all required persistent data directories exist."""
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    settings.avatars_dir.mkdir(parents=True, exist_ok=True)
    settings.thumbs_dir.mkdir(parents=True, exist_ok=True)
    settings.backups_dir.mkdir(parents=True, exist_ok=True)
    settings.exports_dir.mkdir(parents=True, exist_ok=True)


def resolve_api_key(settings: Settings) -> str:
    """Return configured API key, or load/generate one persisted under data_dir."""
    if settings.api_key.strip():
        return settings.api_key.strip()
    ensure_data_dirs(settings)
    key_file = settings.api_key_file
    if key_file.exists():
        stored = key_file.read_text(encoding="utf-8").strip()
        if stored:
            settings.api_key = stored
            return stored
    generated = f"cv_{secrets.token_hex(24)}"
    key_file.write_text(generated, encoding="utf-8")
    settings.api_key = generated
    return generated


def get_settings() -> Settings:
    """Build fresh settings from current environment."""
    return Settings()
