#!/usr/bin/env bash
# Uploads a built SDK file to Azure Blob Storage and purges the Front Door cache.
#
#   dist/apphud.js             -> web/v2/apphud.js           (https://js.apphud.com/web/v2/apphud.js)
#   dist/v3/apphud-checkout.js -> web/v3/apphud-checkout.js  (https://js.apphud.com/web/v3/apphud-checkout.js)
#
# The file currently in Azure is kept as *.previous.js before it is overwritten
# (npm run rollback puts it back).
# Requires the Azure CLI (`brew install azure-cli`) and `az login`.

set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/lib/azure.sh

choose_target "deploy"

if [[ ! -f "$LOCAL_FILE" ]]; then
  red "$LOCAL_FILE not found. Build it first (is this the right branch?)."
  exit 1
fi

azure_login

# --- compare local vs azure ----------------------------------------------------

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
REMOTE_FILE="$TMP_DIR/remote.js"

if blob_exists "$BLOB"; then
  REMOTE_EXISTS="true"
  blob_download "$BLOB" "$REMOTE_FILE"
  REMOTE_VERSION="$(version_of "$REMOTE_FILE")"
else
  REMOTE_EXISTS="false"
  REMOTE_VERSION=""
fi
LOCAL_VERSION="$(version_of "$LOCAL_FILE")"

echo
divider
bold "Deploy ${LOCAL_FILE} -> ${PUBLIC_HOST}${URL_PATH}"
echo "  Version to upload:   ${LOCAL_VERSION:-unknown} ($(size_of "$LOCAL_FILE") bytes)"
if [[ "$REMOTE_EXISTS" == "true" ]]; then
  echo "  Version in Azure:    ${REMOTE_VERSION:-unknown} ($(size_of "$REMOTE_FILE") bytes)"
  echo "  The current ${BLOB} (${REMOTE_VERSION:-unknown}) will be renamed to ${PREVIOUS_BLOB}"
  echo "  (the existing ${PREVIOUS_BLOB} will be overwritten)."
else
  echo "  Version in Azure:    none (${BLOB} does not exist yet)"
fi

if [[ -z "$LOCAL_VERSION" ]]; then
  divider
  red "Error: cannot read the version from ${LOCAL_FILE}."
  exit 1
fi
if [[ "$LOCAL_VERSION" == "$REMOTE_VERSION" ]]; then
  divider
  red "Error: version ${LOCAL_VERSION} is already deployed. You forgot to bump the library version in package.json."
  exit 1
fi

echo
read -r -p "Continue? [y/N]: " confirm
divider
[[ "$confirm" =~ ^[Yy]$ ]] || { echo "Aborted."; exit 0; }

# --- upload --------------------------------------------------------------------

if [[ "$REMOTE_EXISTS" == "true" ]]; then
  echo "Saving current version as ${PREVIOUS_BLOB}..."
  blob_upload "$PREVIOUS_BLOB" "$REMOTE_FILE"
fi

echo "Uploading ${LOCAL_FILE} -> ${BLOB}..."
blob_upload "$BLOB" "$LOCAL_FILE"

# Verify against storage, not the CDN: the purge below is not awaited.
blob_verify "$BLOB" "$LOCAL_FILE" "$TMP_DIR/uploaded.js"

# --- purge ---------------------------------------------------------------------

PURGE_PATHS=("$URL_PATH")
[[ "$REMOTE_EXISTS" == "true" ]] && PURGE_PATHS+=("/${CONTAINER}/${PREVIOUS_BLOB}")
purge "${PURGE_PATHS[@]}"

green "Done: ${PUBLIC_HOST}${URL_PATH}"
echo "Check in 5-15 minutes that the file itself shows version ${LOCAL_VERSION}."
