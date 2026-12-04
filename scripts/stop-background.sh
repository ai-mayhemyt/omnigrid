#!/usr/bin/env bash
set -euo pipefail

DATA_DIR="${OMNIGRID_DATA_DIR:-${HOME}/.omnigrid}"
PID_FILE="${DATA_DIR}/omnigrid.pid"

if [[ ! -f "${PID_FILE}" ]]; then
  echo "OmniGrid background PID file not found at ${PID_FILE}."
  exit 0
fi

PID="$(cat "${PID_FILE}" 2>/dev/null || true)"
if [[ -z "${PID}" ]]; then
  rm -f "${PID_FILE}"
  echo "Removed empty PID file."
  exit 0
fi

if ! kill -0 "${PID}" 2>/dev/null; then
  rm -f "${PID_FILE}"
  echo "OmniGrid process ${PID} is not running."
  exit 0
fi

kill "${PID}" 2>/dev/null || true
for _ in $(seq 1 10); do
  if ! kill -0 "${PID}" 2>/dev/null; then
    break
  fi
  sleep 0.5
done

if kill -0 "${PID}" 2>/dev/null; then
  kill -9 "${PID}" 2>/dev/null || true
fi

rm -f "${PID_FILE}"
echo "OmniGrid background server stopped (PID ${PID})."
