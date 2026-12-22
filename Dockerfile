# Stage 1: Build React + TypeScript + Tailwind frontend natively on builder arch
FROM --platform=$BUILDPLATFORM node:22-alpine AS frontend-builder

WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# Stage 2: Python 3.12 FastAPI runtime + static assets
FROM python:3.12-slim

LABEL org.opencontainers.image.title="CardVault" \
      org.opencontainers.image.description="Self-hosted Character Card Central Vault & Dual-End Sync Manager" \
      org.opencontainers.image.source="https://github.com/WLGH01/CardVault" \
      net.unraid.docker.icon="https://raw.githubusercontent.com/WLGH01/CardVault/main/frontend/public/icon.png" \
      net.unraid.docker.webui="http://[IP]:[PORT:8000]/"

RUN apt-get update && apt-get install -y --no-install-recommends \
        gosu \
        curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/backend

COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/ /app/backend/
COPY --from=frontend-builder /build/frontend/dist /app/frontend/dist
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh && mkdir -p /app/data

# Limit glibc worker arenas and return large free regions after sync bursts.
ENV MALLOC_ARENA_MAX=2 \
    MALLOC_TRIM_THRESHOLD_=262144 \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    CARDVAULT_DATA_DIR=/app/data \
    CARDVAULT_STATIC_DIR=/app/frontend/dist \
    CARDVAULT_PORT=8000 \
    PUID=99 \
    PGID=100 \
    UMASK=022

VOLUME ["/app/data"]

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -fsS http://127.0.0.1:${CARDVAULT_PORT}/api/health >/dev/null || exit 1

ENTRYPOINT ["/entrypoint.sh"]
