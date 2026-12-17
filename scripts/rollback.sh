#!/usr/bin/env bash
# Puts the previous SDK version back: swaps web/<path>.js with web/<path>.previous.js
# in Azure Blob Storage and purges the Front Door cache for both.
#
# It is a swap, so the version being rolled back stays available as *.previous.js,
# and running the rollback a second time undoes it.
# Requires the Azure CLI (`brew install azure-cli`) and `az login`.

set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/lib/azure.sh

choose_target "roll back"
PREVIOUS_URL_PATH="/${CONTAINER}/${PREVIOUS_BLOB}"

azure_login

# --- read both versions --------------------------------------------------------

if ! blob_exists "$PREVIOUS_BLOB"; then
  red "Error: ${PREVIOUS_BLOB} does not exist in Azure. There is nothing to roll back to."
  exit 1
fi
if ! blob_exists "$BLOB"; then
  red "Error: ${BLOB} does not exist in Azure."
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
CURRENT_FILE="$TMP_DIR/current.js"
PREVIOUS_FILE="$TMP_DIR/previous.js"

blob_download "$BLOB" "$CURRENT_FILE"
blob_download "$PREVIOUS_BLOB" "$PREVIOUS_FILE"
CURRENT_VERSION="$(version_of "$CURRENT_FILE")"
PREVIOUS_VERSION="$(version_of "$PREVIOUS_FILE")"

echo
divider
bold "Roll back ${PUBLIC_HOST}${URL_PATH}"
echo "  Live now:     ${CURRENT_VERSION:-unknown} ($(size_of "$CURRENT_FILE") bytes)"
echo "  Restore:      ${PREVIOUS_VERSION:-unknown} ($(size_of "$PREVIOUS_FILE") bytes)  <- ${PREVIOUS_BLOB}"
echo "  ${BLOB} (${CURRENT_VERSION:-unknown}) will be kept as ${PREVIOUS_BLOB},"
echo "  so running the rollback again brings it back."

if [[ "$(hash_of "$CURRENT_FILE")" == "$(hash_of "$PREVIOUS_FILE")" ]]; then
  divider
  red "Error: ${BLOB} and ${PREVIOUS_BLOB} are the same file. Nothing to roll back."
  exit 1
fi

echo
read -r -p "Continue? [y/N]: " confirm
divider
[[ "$confirm" =~ ^[Yy]$ ]] || { echo "Aborted."; exit 0; }

# --- swap ----------------------------------------------------------------------

# Both files are in TMP_DIR, so the order cannot lose either. The live file goes first.
echo "Restoring ${PREVIOUS_VERSION:-unknown} -> ${BLOB}..."
blob_upload "$BLOB" "$PREVIOUS_FILE"
blob_verify "$BLOB" "$PREVIOUS_FILE" "$TMP_DIR/check-current.js"

echo "Keeping ${CURRENT_VERSION:-unknown} as ${PREVIOUS_BLOB}..."
blob_upload "$PREVIOUS_BLOB" "$CURRENT_FILE"
blob_verify "$PREVIOUS_BLOB" "$CURRENT_FILE" "$TMP_DIR/check-previous.js"

# --- purge ---------------------------------------------------------------------

purge "$URL_PATH" "$PREVIOUS_URL_PATH"

green "Done: ${PUBLIC_HOST}${URL_PATH}"
echo "Check in 5-15 minutes that the file itself shows version ${PREVIOUS_VERSION:-unknown}."
