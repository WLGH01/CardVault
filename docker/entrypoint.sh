#!/bin/sh
set -eu

PUID="${PUID:-99}"
PGID="${PGID:-100}"
UMASK="${UMASK:-022}"
CARDVAULT_DATA_DIR="${CARDVAULT_DATA_DIR:-/app/data}"
CARDVAULT_PORT="${CARDVAULT_PORT:-8000}"

umask "${UMASK}"

if ! getent group "${PGID}" >/dev/null 2>&1; then
    groupadd -g "${PGID}" cardvault
fi
GROUP_NAME="$(getent group "${PGID}" | cut -d: -f1)"

if ! getent passwd "${PUID}" >/dev/null 2>&1; then
    useradd -u "${PUID}" -g "${PGID}" -M -s /bin/sh cardvault
fi
USER_NAME="$(getent passwd "${PUID}" | cut -d: -f1)"

mkdir -p "${CARDVAULT_DATA_DIR}" \
         "${CARDVAULT_DATA_DIR}/avatars" \
         "${CARDVAULT_DATA_DIR}/backups" \
         "${CARDVAULT_DATA_DIR}/exports"

chown -R "${PUID}:${PGID}" "${CARDVAULT_DATA_DIR}"

echo "[CardVault] Starting as ${USER_NAME}(${PUID}):${GROUP_NAME}(${PGID}) on port ${CARDVAULT_PORT}"
echo "[CardVault] Data directory: ${CARDVAULT_DATA_DIR}"

exec gosu "${PUID}:${PGID}" uvicorn app.main:app --host 0.0.0.0 --port "${CARDVAULT_PORT}"
