#!/usr/bin/env zsh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
TARGET_USER="${1:-}"

if [[ -z "${TARGET_USER}" ]]; then
  echo "Usage: ./start_x_adapter_capture_tmux.sh <x_username>" >&2
  exit 1
fi

SAFE_TARGET_USER="${TARGET_USER//[^A-Za-z0-9_]/-}"
OUTPUT_DIR="${OUTPUT_DIR:-${ROOT_DIR}/x-capture-output/users/${TARGET_USER}-bb}"
SESSION_NAME="${X_CAPTURE_TMUX_SESSION:-xcap-${SAFE_TARGET_USER}}"
COMMAND_BIN="${X_CAPTURE_BROWSER_COMMAND:-bb-chrome}"
MAX_PAGES="${MAX_PAGES:-250}"
PAGE_SIZE="${PAGE_SIZE:-100}"
MAX_EMPTY_PAGES="${MAX_EMPTY_PAGES:-12}"
MIN_DELAY_MS="${MIN_DELAY_MS:-15000}"
MAX_DELAY_MS="${MAX_DELAY_MS:-30000}"

mkdir -p "${OUTPUT_DIR}/logs"
LOG_FILE="${OUTPUT_DIR}/logs/adapter-$(date +%Y%m%d-%H%M%S).log"
PID_FILE="${OUTPUT_DIR}/capture.pid"
SESSION_FILE="${OUTPUT_DIR}/capture.tmux-session"

if tmux has-session -t "${SESSION_NAME}" 2>/dev/null; then
  echo "tmux session already running: ${SESSION_NAME}"
  echo "log directory: ${OUTPUT_DIR}/logs"
  exit 0
fi

COMMAND=(
  cd "${ROOT_DIR}" '&&'
  node run_x_adapter_timeline.mjs "${TARGET_USER}"
  --output-dir "${OUTPUT_DIR}"
  --command "${COMMAND_BIN}"
  --max-pages "${MAX_PAGES}"
  --page-size "${PAGE_SIZE}"
  --max-empty-pages "${MAX_EMPTY_PAGES}"
  --min-delay-ms "${MIN_DELAY_MS}"
  --max-delay-ms "${MAX_DELAY_MS}"
  '>>' "${LOG_FILE}" '2>&1'
)

tmux new-session -d -s "${SESSION_NAME}" "${(j: :)COMMAND}"
tmux display-message -p -t "${SESSION_NAME}" "#{pane_pid}" > "${PID_FILE}"
echo "${SESSION_NAME}" > "${SESSION_FILE}"

echo "session=${SESSION_NAME}"
echo "pane_pid=$(cat "${PID_FILE}")"
echo "log=${LOG_FILE}"
echo "output_dir=${OUTPUT_DIR}"
