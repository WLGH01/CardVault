from __future__ import annotations

import secrets
from fastapi import Header, HTTPException, Request, status

from app.core.config import Settings, resolve_api_key


def get_active_api_key(request: Request) -> str:
    """Retrieve the active API key from app state or settings."""
    settings: Settings = request.app.state.settings
    if not settings.api_key:
        return resolve_api_key(settings)
    return settings.api_key


def verify_api_key(
    request: Request,
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
) -> str:
    """Validate X-API-Key header for external sync & integration endpoints."""
    expected = get_active_api_key(request)
    if not x_api_key or not secrets.compare_digest(x_api_key.strip(), expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing X-API-Key header",
        )
    return x_api_key
