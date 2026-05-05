#!/usr/bin/env bash
set -euo pipefail

# Null City - Dev Status
# Prints a compact health and world-state snapshot for local/VPS demos.

API_URL="${API_URL:-http://localhost:3001}"
PORTAL_URL="${PORTAL_URL:-http://localhost:3002}"
WEB_URL="${WEB_URL:-http://127.0.0.1:5173/visit}"
CORE_NAMESPACE="${CORE_NAMESPACE:-null-city-core}"
HOUSING_NAMESPACE="${HOUSING_NAMESPACE:-null-city-housing}"
RESIDENTS_NAMESPACE="${RESIDENTS_NAMESPACE:-null-city-residents}"
DB_USER="${DB_USER:-nullcity}"
DB_NAME="${DB_NAME:-nullcity}"

show_help() {
  cat <<'EOF'
Null City - Dev Status

Usage:
  ./scripts/dev-status.sh

Shows local/VPS demo health:
  - services: City API, Portal Gateway, Web App, Postgres, NATS
  - residents: alive/dead residents, locations, credits, runtime pods
  - places: deployed place status, credit pools, exits
  - providers: configured memory and local inference hints

Environment:
  API_URL              City API URL. Defaults to http://localhost:3001
  PORTAL_URL           Portal Gateway URL. Defaults to http://localhost:3002
  WEB_URL              Web UI URL. Defaults to http://127.0.0.1:5173/visit
  LOCAL_INFERENCE_URL  OpenAI-compatible local/hosted base URL.
  LOCAL_INFERENCE_MODEL
                       Model ID exposed by the local/hosted endpoint.
  LOCAL_INFERENCE_ENABLE_THINKING
                       Set true to allow Qwen thinking. Defaults to false.
  CORE_NAMESPACE       Core namespace. Defaults to null-city-core
  HOUSING_NAMESPACE    Housing namespace. Defaults to null-city-housing
  RESIDENTS_NAMESPACE  Resident-built places namespace. Defaults to null-city-residents
EOF
}

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
  show_help
  exit 0
fi

section() {
  echo ""
  echo "== $1 =="
}

ok() {
  printf "  %-24s OK\n" "$1"
}

warn() {
  printf "  %-24s %s\n" "$1" "$2"
}

check_http() {
  local label="$1"
  local url="$2"
  local code
  code="$(curl -s -o /dev/null -w "%{http_code}" "$url" 2>/dev/null || true)"
  if [[ "$code" =~ ^[23] ]]; then
    ok "$label"
  else
    warn "$label" "DOWN (${code:-no response})"
  fi
}

local_inference_models_url() {
  local trimmed="${1%/}"
  if [[ "$trimmed" == */v1 ]]; then
    echo "$trimmed/models"
  else
    echo "$trimmed/v1/models"
  fi
}

have_kubectl() {
  command -v kubectl >/dev/null 2>&1
}

postgres_ready() {
  have_kubectl && kubectl -n "$CORE_NAMESPACE" get pod postgres-0 >/dev/null 2>&1
}

psql_table() {
  kubectl -n "$CORE_NAMESPACE" exec -i postgres-0 -- \
    psql -U "$DB_USER" -d "$DB_NAME" -P pager=off "$@"
}

echo "=== Null City - Dev Status ==="
echo ""
echo "  City API:        $API_URL"
echo "  Portal Gateway:  $PORTAL_URL"
echo "  Web App:         $WEB_URL"

section "services"
check_http "city-api" "$API_URL/health"
check_http "portal-gateway" "$PORTAL_URL/health"
check_http "webapp" "$WEB_URL"

if have_kubectl; then
  if kubectl -n "$CORE_NAMESPACE" get pod postgres-0 >/dev/null 2>&1; then
    ok "postgres pod"
  else
    warn "postgres pod" "MISSING"
  fi

  if kubectl -n "$CORE_NAMESPACE" get pod nats-0 >/dev/null 2>&1; then
    ok "nats pod"
  else
    warn "nats pod" "MISSING"
  fi
else
  warn "kubectl" "not found"
fi

section "providers"
if [[ -n "${HONCHO_API_URL:-}" || -n "${HONCHO_API_KEY:-}" || "${HONCHO_MEMORY_PROVIDER:-}" == "honcho" ]]; then
  warn "memory" "Honcho API"
else
  warn "memory" "local demo shim"
fi

if [[ -n "${LOCAL_INFERENCE_URL:-}" ]]; then
  check_http "local inference" "$(local_inference_models_url "$LOCAL_INFERENCE_URL")"
  warn "inference model" "${LOCAL_INFERENCE_MODEL:-${INFERENCE_MODEL:-unspecified}}"
  warn "inference thinking" "${LOCAL_INFERENCE_ENABLE_THINKING:-false}"
else
  warn "local inference" "LOCAL_INFERENCE_URL not set in this shell"
fi

if postgres_ready; then
  RESIDENT_TOKEN="$(kubectl -n "$CORE_NAMESPACE" exec -i postgres-0 -- \
    psql -U "$DB_USER" -d "$DB_NAME" -t -A -c \
    "SELECT api_token FROM residents WHERE status = 'alive' ORDER BY birth_time DESC LIMIT 1;" 2>/dev/null || true)"
  if [[ -n "$RESIDENT_TOKEN" ]]; then
    CITY_MODELS="$(curl -sf "$API_URL/v1/global-services/inference/models" \
      -H "Authorization: Bearer $RESIDENT_TOKEN" 2>/dev/null || true)"
    if [[ -n "$CITY_MODELS" ]]; then
      CITY_LOCAL_MODEL="$(python3 -c '
import json
import sys

data = json.load(sys.stdin)
for model in data.get("models", []):
    if model.get("provider") == "local":
        print(model.get("id", ""))
        break
' <<<"$CITY_MODELS" 2>/dev/null || true)"
      if [[ -n "$CITY_LOCAL_MODEL" ]]; then
        warn "city-api local model" "$CITY_LOCAL_MODEL"
      fi
    fi
  fi
fi

if ! postgres_ready; then
  echo ""
  echo "Postgres is not reachable through kubectl, so DB-backed status is unavailable."
  exit 0
fi

section "residents"
psql_table -c "
SELECT
  r.name,
  r.id,
  r.status,
  r.current_location AS location,
  round(r.credits::numeric, 2) AS credits,
  COALESCE(rl.location, '-') AS presence
FROM residents r
LEFT JOIN resident_locations rl ON rl.resident_id = r.id
ORDER BY r.status, r.name, r.birth_time DESC;
"

if have_kubectl && kubectl get namespace "$HOUSING_NAMESPACE" >/dev/null 2>&1; then
  echo ""
  kubectl -n "$HOUSING_NAMESPACE" get pods || true
fi

section "places"
psql_table -c "
SELECT
  dp.name,
  dp.id,
  dp.status,
  round(COALESCE(cp.balance, 0)::numeric, 2) AS balance,
  COALESCE(cp.upkeep_per_tick, 0) AS upkeep
FROM deployed_pods dp
LEFT JOIN credit_pools cp ON cp.id = dp.credit_pool_id
ORDER BY dp.status, dp.name;
"

if have_kubectl && kubectl get namespace "$RESIDENTS_NAMESPACE" >/dev/null 2>&1; then
  echo ""
  kubectl -n "$RESIDENTS_NAMESPACE" get pods || true
fi

section "exits"
psql_table -c "
SELECT
  id,
  from_pod,
  to_pod,
  visibility,
  entrance_description
FROM connections
ORDER BY created_at, id;
"
