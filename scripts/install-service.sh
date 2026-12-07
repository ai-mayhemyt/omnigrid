#!/usr/bin/env bash
set -euo pipefail

PORT="${PORT:-8080}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --port)
      PORT="${2:-8080}"
      shift 2
      ;;
    --port=*)
      PORT="${1#*=}"
      shift
      ;;
    *)
      shift
      ;;
  esac
done

if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run with sudo: sudo PORT=${PORT} bash scripts/install-service.sh"
  exit 1
fi

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVICE_USER="${SUDO_USER:-$(id -un)}"
SERVICE_HOME="$(getent passwd "${SERVICE_USER}" | cut -d: -f6 || echo "${HOME}")"
DATA_DIR="${OMNIGRID_DATA_DIR:-${SERVICE_HOME}/.omnigrid}"

find_bin() {
  local name="$1"
  local found=""
  found="$(command -v "${name}" || true)"
  if [[ -z "${found}" && -d "${SERVICE_HOME}/.nvm/versions/node" ]]; then
    found="$(find "${SERVICE_HOME}/.nvm/versions/node" -maxdepth 3 -type f -name "${name}" 2>/dev/null | sort -V | tail -n 1 || true)"
  fi
  if [[ -z "${found}" && -x "/usr/local/bin/${name}" ]]; then
    found="/usr/local/bin/${name}"
  fi
  if [[ -z "${found}" && -x "/usr/bin/${name}" ]]; then
    found="/usr/bin/${name}"
  fi
  echo "${found}"
}

NODE_BIN="$(find_bin node)"
NPM_BIN="$(find_bin npm)"

if [[ -z "${NODE_BIN}" || -z "${NPM_BIN}" ]]; then
  echo "Error: Could not find node/npm binaries."
  exit 1
fi

BIN_DIR="$(dirname "${NODE_BIN}")"

mkdir -p "${DATA_DIR}"
chown -R "${SERVICE_USER}:${SERVICE_USER}" "${DATA_DIR}"

if [[ ! -d "${APP_DIR}/dist" ]]; then
  echo "Building OmniGrid production bundle..."
  su - "${SERVICE_USER}" -c "cd '${APP_DIR}' && PATH='${BIN_DIR}:/usr/local/bin:/usr/bin:/bin' '${NPM_BIN}' run build"
fi

if [[ -f "${APP_DIR}/node_modules/tsx/dist/cli.mjs" ]]; then
  EXEC_CMD="${NODE_BIN} ${APP_DIR}/node_modules/tsx/dist/cli.mjs ${APP_DIR}/server.ts --prod"
else
  EXEC_CMD="${NPM_BIN} start"
fi

UNIT_PATH="/etc/systemd/system/omnigrid.service"
cat > "${UNIT_PATH}" <<EOF
[Unit]
Description=OmniGrid Media Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
Environment=PORT=${PORT}
Environment=HOME=${SERVICE_HOME}
Environment=OMNIGRID_DATA_DIR=${DATA_DIR}
Environment=PATH=${BIN_DIR}:/usr/local/bin:/usr/bin:/bin
ExecStart=${EXEC_CMD}
Restart=always
RestartSec=3
KillSignal=SIGTERM
TimeoutStopSec=15
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

if [[ -f "${DATA_DIR}/omnigrid.pid" ]]; then
  OLD_PID="$(cat "${DATA_DIR}/omnigrid.pid" 2>/dev/null || true)"
  if [[ -n "${OLD_PID}" ]] && kill -0 "${OLD_PID}" 2>/dev/null; then
    echo "Stopping previous background OmniGrid process (PID ${OLD_PID})..."
    kill "${OLD_PID}" 2>/dev/null || true
    sleep 1
  fi
  rm -f "${DATA_DIR}/omnigrid.pid"
fi

systemctl daemon-reload
systemctl enable omnigrid.service
systemctl restart omnigrid.service
sleep 1.5

if ! systemctl is-active --quiet omnigrid.service; then
  echo "Error: omnigrid.service failed to start. Recent logs:"
  journalctl -u omnigrid.service -n 30 --no-pager || true
  exit 1
fi

echo ""
echo "OmniGrid systemd service installed and started on port ${PORT}."
echo "Config saved persistently at: ${DATA_DIR}/omnigrid-config.json"
echo "You can now safely close your SSH session."
echo ""
echo "Useful commands:"
echo "  sudo systemctl status omnigrid"
echo "  sudo systemctl restart omnigrid"
echo "  journalctl -u omnigrid -f"
