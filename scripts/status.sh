#!/usr/bin/env zsh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TARGET_USER="${1:-}"

if [[ -z "${TARGET_USER}" ]]; then
  echo "Usage: ./scripts/status.sh <x_username>" >&2
  exit 1
fi

OUTPUT_DIR="${OUTPUT_DIR:-${ROOT_DIR}/x-capture-output/users/${TARGET_USER}-bb}"

echo "Output: ${OUTPUT_DIR}"
echo

for session in "xuser-${TARGET_USER}" "xcap-${TARGET_USER}" "xsearch-${TARGET_USER}"; do
  if tmux has-session -t "${session}" 2>/dev/null; then
    tmux display-message -p -t "${session}" "session=#{session_name} pane_pid=#{pane_pid} command=#{pane_current_command}"
  fi
done

if [[ -f "${OUTPUT_DIR}/tweets.jsonl" ]]; then
  wc -l "${OUTPUT_DIR}/tweets.jsonl"
fi

if [[ -f "${OUTPUT_DIR}/state.json" ]]; then
  echo
  echo "Timeline state:"
  jq '{updatedAt, adapterTimelineFinishedAt, adapterTimelineStopReason, adapterTimelineTotalKnownTweets, adapterTimelineTotalFreshThisRun}' "${OUTPUT_DIR}/state.json" || true
fi

if [[ -f "${OUTPUT_DIR}/search_state.json" ]]; then
  echo
  echo "Search state:"
  jq '{updatedAt, finishedAt, stopReason, totalKnownTweets, processedRangesThisRun, lastRange, error}' "${OUTPUT_DIR}/search_state.json" || true
fi

echo
echo "Latest logs:"
ls -t "${OUTPUT_DIR}"/logs/*.log 2>/dev/null | head -n 5 || true
