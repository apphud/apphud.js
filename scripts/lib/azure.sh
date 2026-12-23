# Shared settings and helpers for scripts/deploy.sh and scripts/rollback.sh. Source it, do not run it.

SUBSCRIPTION="f7a0b81d-6684-44fd-bbb4-9b5e7255c06c"
RESOURCE_GROUP="apphud_group"
STORAGE_ACCOUNT="apphud"
CONTAINER="web"
AFD_PROFILE="apphud"
AFD_ENDPOINT="apphud"
AFD_DOMAINS=("js.apphud.com" "apphud.azureedge.net")
PUBLIC_HOST="https://js.apphud.com"
CONTENT_TYPE="text/javascript"

red()   { printf '\033[31m%s\033[0m\n' "$*"; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }
bold()  { printf '\033[1m%s\033[0m\n' "$*"; }
divider() { printf '%*s\n' 64 '' | tr ' ' '-'; }

hash_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

# Reads the version from the banner: window.ApphudSDKVersion="2.5.7" / window.ApphudCheckoutVersion="3.0.0"
version_of() {
  head -c 512 "$1" | grep -oE 'Apphud[A-Za-z]*Version *= *["'"'"'][^"'"'"']+' | head -1 | sed -E 's/.*["'"'"']//' || true
}

size_of() { wc -c < "$1" | tr -d ' '; }

# Asks which bundle to work on and sets LOCAL_FILE, BLOB, PREVIOUS_BLOB, URL_PATH.
# $1 is the verb for the prompt: "deploy" or "roll back".
choose_target() {
  divider
  bold "What do you want to $1?"
  echo "  1) dist/apphud.js             -> ${CONTAINER}/v2/apphud.js"
  echo "  2) dist/v3/apphud-checkout.js -> ${CONTAINER}/v3/apphud-checkout.js"
  read -r -p "Choose [1/2]: " choice
  divider

  case "$choice" in
    1) LOCAL_FILE="dist/apphud.js";             BLOB="v2/apphud.js" ;;
    2) LOCAL_FILE="dist/v3/apphud-checkout.js"; BLOB="v3/apphud-checkout.js" ;;
    *) red "Unknown choice: '$choice'"; exit 1 ;;
  esac

  PREVIOUS_BLOB="${BLOB%.js}.previous.js"
  URL_PATH="/${CONTAINER}/${BLOB}"
}

azure_login() {
  if ! az account show >/dev/null 2>&1; then
    echo "Not logged in to Azure, running az login..."
    az login >/dev/null
  fi

  # Data-plane access through the account key (the login has no Storage Blob Data role).
  AZURE_STORAGE_KEY="$(az storage account keys list \
    --subscription "$SUBSCRIPTION" -g "$RESOURCE_GROUP" -n "$STORAGE_ACCOUNT" \
    --query '[0].value' -o tsv)"
  export AZURE_STORAGE_ACCOUNT="$STORAGE_ACCOUNT" AZURE_STORAGE_KEY
}

blob_exists()   { [[ "$(az storage blob exists -c "$CONTAINER" -n "$1" --query exists -o tsv)" == "true" ]]; }
blob_download() { az storage blob download -c "$CONTAINER" -n "$1" -f "$2" --no-progress -o none; }
blob_upload()   { az storage blob upload -c "$CONTAINER" -n "$1" -f "$2" --overwrite --content-type "$CONTENT_TYPE" --no-progress -o none; }

# Checks the blob in storage (not the CDN) against a local file. $3 is a scratch path.
blob_verify() {
  blob_download "$1" "$3"
  if [[ "$(hash_of "$3")" != "$(hash_of "$2")" ]]; then
    red "Error: $1 in storage does not match $2."
    exit 1
  fi
}

# Purges the given URL paths from Front Door. Not awaited.
purge() {
  echo "Requesting Front Door cache purge for $*..."
  az afd endpoint purge --subscription "$SUBSCRIPTION" -g "$RESOURCE_GROUP" \
    --profile-name "$AFD_PROFILE" --endpoint-name "$AFD_ENDPOINT" \
    --domains "[$(IFS=,; echo "${AFD_DOMAINS[*]}")]" \
    --content-paths "[$(IFS=,; echo "$*")]" --no-wait -o none
}
