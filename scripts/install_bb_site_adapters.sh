#!/usr/bin/env zsh
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BB_SITES_DIR="${BB_SITES_DIR:-${HOME}/.bb-browser/bb-sites}"

mkdir -p "${BB_SITES_DIR}/twitter"
cp "${ROOT_DIR}/adapters/twitter/search.js" "${BB_SITES_DIR}/twitter/search.js"

echo "Installed patched twitter/search adapter to ${BB_SITES_DIR}/twitter/search.js"
echo "Restart bb-browser/bb-chrome daemon before using the patched adapter:"
echo "  bb-chrome daemon stop"
