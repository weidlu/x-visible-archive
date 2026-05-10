#!/usr/bin/env zsh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
TARGET_USER="${1:-}"

if [[ -z "${TARGET_USER}" ]]; then
  echo "Usage: ./start_x_search_backfill_tmux.sh <x_username>" >&2
  exit 1
fi

SAFE_TARGET_USER="${TARGET_USER//[^A-Za-z0-9_]/-}"
OUTPUT_DIR="${OUTPUT_DIR:-${ROOT_DIR}/x-capture-output/users/${TARGET_USER}-bb}"
SESSION_NAME="${X_SEARCH_TMUX_SESSION:-xsearch-${SAFE_TARGET_USER}}"
COMMAND_BIN="${X_CAPTURE_BROWSER_COMMAND:-bb-chrome}"
START_DATE="${START_DATE:-2021-01-01}"
END_DATE="${END_DATE:-}"
COUNT="${COUNT:-50}"
MIN_DELAY_MS="${MIN_DELAY_MS:-20000}"
MAX_DELAY_MS="${MAX_DELAY_MS:-40000}"

mkdir -p "${OUTPUT_DIR}/logs"
LOG_FILE="${OUTPUT_DIR}/logs/search-backfill-$(date +%Y%m%d-%H%M%S).log"
PID_FILE="${OUTPUT_DIR}/search-backfill.pid"
SESSION_FILE="${OUTPUT_DIR}/search-backfill.tmux-session"

if tmux has-session -t "${SESSION_NAME}" 2>/dev/null; then
  echo "tmux session already running: ${SESSION_NAME}"
  echo "log directory: ${OUTPUT_DIR}/logs"
  exit 0
fi

COMMAND=(
  cd "${ROOT_DIR}" '&&'
  node run_x_search_backfill.mjs "${TARGET_USER}"
  --output-dir "${OUTPUT_DIR}"
  --command "${COMMAND_BIN}"
  --start-date "${START_DATE}"
  --count "${COUNT}"
  --min-delay-ms "${MIN_DELAY_MS}"
  --max-delay-ms "${MAX_DELAY_MS}"
  '>>' "${LOG_FILE}" '2>&1'
)

if [[ -n "${END_DATE}" ]]; then
  COMMAND=(
    cd "${ROOT_DIR}" '&&'
    node run_x_search_backfill.mjs "${TARGET_USER}"
    --output-dir "${OUTPUT_DIR}"
    --command "${COMMAND_BIN}"
    --start-date "${START_DATE}"
    --end-date "${END_DATE}"
    --count "${COUNT}"
    --min-delay-ms "${MIN_DELAY_MS}"
    --max-delay-ms "${MAX_DELAY_MS}"
    '>>' "${LOG_FILE}" '2>&1'
  )
fi

tmux new-session -d -s "${SESSION_NAME}" "${(j: :)COMMAND}"
tmux display-message -p -t "${SESSION_NAME}" "#{pane_pid}" > "${PID_FILE}"
echo "${SESSION_NAME}" > "${SESSION_FILE}"

echo "session=${SESSION_NAME}"
echo "pane_pid=$(cat "${PID_FILE}")"
echo "log=${LOG_FILE}"
echo "output_dir=${OUTPUT_DIR}"
