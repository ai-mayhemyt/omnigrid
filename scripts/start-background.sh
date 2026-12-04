#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${OMNIGRID_DATA_DIR:-${HOME}/.omnigrid}"
PID_FILE="${DATA_DIR}/omnigrid.pid"
LOG_FILE="${DATA_DIR}/omnigrid.log"
PORT="${PORT:-8080}"

mkdir -p "${DATA_DIR}"

if [[ -f "${PID_FILE}" ]]; then
  OLD_PID="$(cat "${PID_FILE}" 2>/dev/null || true)"
  if [[ -n "${OLD_PID}" ]] && kill -0 "${OLD_PID}" 2>/dev/null; then
    echo "OmniGrid is already running in background (PID ${OLD_PID})."
    echo "Logs: ${LOG_FILE}"
    exit 0
  fi
  rm -f "${PID_FILE}"
fi

cd "${APP_DIR}"
if [[ ! -d "${APP_DIR}/dist" ]]; then
  echo "Building OmniGrid production bundle..."
  npm run build
fi

if [[ -f "${APP_DIR}/node_modules/tsx/dist/cli.mjs" ]]; then
  CMD=(node "${APP_DIR}/node_modules/tsx/dist/cli.mjs" "${APP_DIR}/server.ts" --prod)
else
  CMD=(npm start)
fi

export NODE_ENV=production
export PORT="${PORT}"
export OMNIGRID_DATA_DIR="${DATA_DIR}"

if command -v setsid >/dev/null 2>&1; then
  setsid nohup "${CMD[@]}" < /dev/null >> "${LOG_FILE}" 2>&1 &
else
  nohup "${CMD[@]}" < /dev/null >> "${LOG_FILE}" 2>&1 &
fi

NEW_PID=$!
echo "${NEW_PID}" > "${PID_FILE}"
sleep 1

if kill -0 "${NEW_PID}" 2>/dev/null; then
  echo "OmniGrid started in background on port ${PORT} (PID ${NEW_PID})."
  echo "Config path: ${DATA_DIR}/omnigrid-config.json"
  echo "Log file:    ${LOG_FILE}"
  echo "Safe to close SSH now. Stop anytime with: npm run stop:bg"
else
  echo "OmniGrid failed to stay running. Last log lines:"
  tail -n 30 "${LOG_FILE}" || true
  rm -f "${PID_FILE}"
  exit 1
fi
