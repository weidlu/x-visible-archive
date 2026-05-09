#!/usr/bin/env zsh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
TARGET_USER="${1:-}"

if [[ -z "${TARGET_USER}" ]]; then
  echo "Usage: ./start_x_user_capture_tmux.sh <x_username_or_url>" >&2
  exit 1
fi

SAFE_TARGET_USER="${TARGET_USER//[^A-Za-z0-9_]/-}"
OUTPUT_DIR="${OUTPUT_DIR:-${ROOT_DIR}/x-capture-output/users/${TARGET_USER}-bb}"
SESSION_NAME="${X_CAPTURE_TMUX_SESSION:-xuser-${SAFE_TARGET_USER}}"
COMMAND_BIN="${X_CAPTURE_BROWSER_COMMAND:-bb-chrome}"

TIMELINE_MAX_PAGES="${TIMELINE_MAX_PAGES:-250}"
TIMELINE_PAGE_SIZE="${TIMELINE_PAGE_SIZE:-100}"
TIMELINE_MAX_EMPTY_PAGES="${TIMELINE_MAX_EMPTY_PAGES:-12}"
TIMELINE_MIN_DELAY_MS="${TIMELINE_MIN_DELAY_MS:-15000}"
TIMELINE_MAX_DELAY_MS="${TIMELINE_MAX_DELAY_MS:-30000}"

SEARCH_START_DATE="${SEARCH_START_DATE:-2021-01-01}"
SEARCH_END_DATE="${SEARCH_END_DATE:-}"
SEARCH_COUNT="${SEARCH_COUNT:-50}"
SEARCH_MIN_DELAY_MS="${SEARCH_MIN_DELAY_MS:-20000}"
SEARCH_MAX_DELAY_MS="${SEARCH_MAX_DELAY_MS:-40000}"

mkdir -p "${OUTPUT_DIR}/logs"
LOG_FILE="${OUTPUT_DIR}/logs/full-capture-$(date +%Y%m%d-%H%M%S).log"
PID_FILE="${OUTPUT_DIR}/full-capture.pid"
SESSION_FILE="${OUTPUT_DIR}/full-capture.tmux-session"

if tmux has-session -t "${SESSION_NAME}" 2>/dev/null; then
  echo "tmux session already running: ${SESSION_NAME}"
  echo "log directory: ${OUTPUT_DIR}/logs"
  exit 0
fi

TIMELINE_COMMAND=(
  node run_x_adapter_timeline.mjs "${TARGET_USER}"
  --output-dir "${OUTPUT_DIR}"
  --command "${COMMAND_BIN}"
  --max-pages "${TIMELINE_MAX_PAGES}"
  --page-size "${TIMELINE_PAGE_SIZE}"
  --max-empty-pages "${TIMELINE_MAX_EMPTY_PAGES}"
  --min-delay-ms "${TIMELINE_MIN_DELAY_MS}"
  --max-delay-ms "${TIMELINE_MAX_DELAY_MS}"
)

SEARCH_COMMAND=(
  node run_x_search_backfill.mjs "${TARGET_USER}"
  --output-dir "${OUTPUT_DIR}"
  --command "${COMMAND_BIN}"
  --start-date "${SEARCH_START_DATE}"
  --count "${SEARCH_COUNT}"
  --min-delay-ms "${SEARCH_MIN_DELAY_MS}"
  --max-delay-ms "${SEARCH_MAX_DELAY_MS}"
)

if [[ -n "${SEARCH_END_DATE}" ]]; then
  SEARCH_COMMAND+=(--end-date "${SEARCH_END_DATE}")
fi

COMMAND=(
  cd "${ROOT_DIR}" '&&'
  "${(@)TIMELINE_COMMAND}"
  '&&'
  "${(@)SEARCH_COMMAND}"
  '>>' "${LOG_FILE}" '2>&1'
)

tmux new-session -d -s "${SESSION_NAME}" "${(j: :)COMMAND}"
tmux display-message -p -t "${SESSION_NAME}" "#{pane_pid}" > "${PID_FILE}"
echo "${SESSION_NAME}" > "${SESSION_FILE}"

echo "session=${SESSION_NAME}"
echo "pane_pid=$(cat "${PID_FILE}")"
echo "log=${LOG_FILE}"
echo "output_dir=${OUTPUT_DIR}"
