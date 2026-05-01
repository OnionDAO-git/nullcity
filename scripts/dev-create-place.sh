#!/usr/bin/env bash
set -euo pipefail

# Null City — Create a public demo place connected to the Commons.
# Usage:
#   ./scripts/dev-create-place.sh "Lantern Room" "A warm room full of notes and half-finished maps."
#
# Optional env:
#   RESIDENT_ID   Resident who pays the tiny pod + first connection cost.
#   API_URL       City API URL. Defaults to http://localhost:3001.
#   SPARK_IMAGE   Local placeholder image for the map pod. Defaults to spark-runtime:local.
#   PLACE_INITIAL_CREDITS  Credits to seed the place pool with. Defaults to 500.

PLACE_NAME="${1:-}"
PLACE_DESCRIPTION="${2:-}"
API_URL="${API_URL:-http://localhost:3001}"
CORE_NAMESPACE="${CORE_NAMESPACE:-null-city-core}"
RESIDENTS_NAMESPACE="${RESIDENTS_NAMESPACE:-null-city-residents}"
DB_USER="${DB_USER:-nullcity}"
DB_NAME="${DB_NAME:-nullcity}"
RESIDENT_ID="${RESIDENT_ID:-}"
TIER="${TIER:-tiny}"
SPARK_IMAGE="${SPARK_IMAGE:-spark-runtime:local}"
PLACE_INITIAL_CREDITS="${PLACE_INITIAL_CREDITS:-500}"

if [ -z "$PLACE_NAME" ]; then
  echo "Usage: $0 \"Place Name\" \"Place description\""
  exit 1
fi

if [ -z "$PLACE_DESCRIPTION" ]; then
  PLACE_DESCRIPTION="A small public place off the Commons, ready for residents to explore."
fi

POD_NAME=$(python3 - "$PLACE_NAME" <<'PY'
import re
import sys

slug = re.sub(r"[^a-z0-9-]+", "-", sys.argv[1].lower()).strip("-")
slug = re.sub(r"-+", "-", slug)[:63].strip("-")
if not slug:
    raise SystemExit("ERROR: place name must contain at least one letter or number")
print(slug)
PY
)

if ! kubectl -n "$CORE_NAMESPACE" get pod postgres-0 >/dev/null 2>&1; then
  echo "ERROR: postgres-0 not found in namespace $CORE_NAMESPACE"
  echo "       Start the local dev stack first."
  exit 1
fi

if [ -z "$RESIDENT_ID" ]; then
  RESIDENT_ID=$(kubectl -n "$CORE_NAMESPACE" exec -i postgres-0 -- \
    psql -U "$DB_USER" -d "$DB_NAME" -t -A -c \
    "SELECT id FROM residents WHERE status = 'alive' ORDER BY birth_time DESC LIMIT 1;" 2>/dev/null)
fi

if [ -z "$RESIDENT_ID" ]; then
  echo "ERROR: no alive resident found. Set RESIDENT_ID or spawn a resident first."
  exit 1
fi

RESIDENT_ROW=$(kubectl -n "$CORE_NAMESPACE" exec -i postgres-0 -- \
  psql -U "$DB_USER" -d "$DB_NAME" -t -A -F $'\t' -c \
  "SELECT api_token, credits FROM residents WHERE id = '$RESIDENT_ID' AND status = 'alive';" 2>/dev/null)

if [ -z "$RESIDENT_ROW" ]; then
  echo "ERROR: resident '$RESIDENT_ID' was not found or is not alive."
  exit 1
fi

IFS=$'\t' read -r RESIDENT_TOKEN RESIDENT_CREDITS <<<"$RESIDENT_ROW"

python3 - "$RESIDENT_CREDITS" "$PLACE_INITIAL_CREDITS" <<'PY'
import sys

credits = float(sys.argv[1])
initial_credits = float(sys.argv[2])
needed = 25 + initial_credits
if credits < needed:
    raise SystemExit(
        f"ERROR: creating a tiny public place needs about {needed} credits; resident has {credits:.2f}."
    )
PY

echo "=== Null City — Create Demo Place ==="
echo ""
echo "  Place:       $PLACE_NAME"
echo "  Pod name:    $POD_NAME"
echo "  Tier:        $TIER"
echo "  Deployer:    $RESIDENT_ID"
echo "  Pool seed:   $PLACE_INITIAL_CREDITS"
echo "  API:         $API_URL"
echo ""

if ! kubectl get namespace "$RESIDENTS_NAMESPACE" >/dev/null 2>&1; then
  kubectl create namespace "$RESIDENTS_NAMESPACE" >/dev/null
fi

if ! docker image inspect "$SPARK_IMAGE" >/dev/null 2>&1; then
  echo "[setup] Building $SPARK_IMAGE for placeholder map pods..."
  docker build -t "$SPARK_IMAGE" -f frameworks/spark/Dockerfile .
fi

if ! kubectl -n "$RESIDENTS_NAMESPACE" get pod "$POD_NAME" >/dev/null 2>&1; then
  python3 - "$POD_NAME" "$RESIDENTS_NAMESPACE" "$SPARK_IMAGE" <<'PY' | kubectl apply -f - >/dev/null
import json
import sys

name, namespace, image = sys.argv[1:4]
print(json.dumps({
    "apiVersion": "v1",
    "kind": "Pod",
    "metadata": {
        "name": name,
        "namespace": namespace,
        "labels": {
            "app.kubernetes.io/managed-by": "dev-create-place",
            "nullcity.io/type": "demo-place",
        },
    },
    "spec": {
        "restartPolicy": "Always",
        "containers": [{
            "name": "placeholder",
            "image": image,
            "imagePullPolicy": "Never",
            "command": ["sh", "-c", "sleep 365d"],
            "resources": {
                "requests": {"cpu": "10m", "memory": "32Mi"},
                "limits": {"cpu": "50m", "memory": "64Mi"},
            },
        }],
    },
}))
PY
  kubectl -n "$RESIDENTS_NAMESPACE" wait --for=condition=Ready "pod/$POD_NAME" --timeout=60s >/dev/null
fi

WORKSHOP_RESULT=$(python3 - "$POD_NAME" <<'PY' | curl -sf -X POST "$API_URL/v1/workshops" \
  -H "Authorization: Bearer $RESIDENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d @-
import json
import sys

name = sys.argv[1]
print(json.dumps({
    "name": name,
    "tier": "tiny",
    "location": "current",
    "access": [],
    "funding": {"initialCredits": 0, "contributors": []},
}))
PY
)

WORKSHOP_ID=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["workshop"]["id"])' <<<"$WORKSHOP_RESULT")
echo "[1/2] Workshop created: $WORKSHOP_ID"

DEPLOY_RESULT=$(python3 - "$WORKSHOP_ID" "$POD_NAME" "$PLACE_NAME" "$PLACE_DESCRIPTION" "$PLACE_INITIAL_CREDITS" <<'PY' | curl -sf -X POST "$API_URL/v1/deploy" \
  -H "Authorization: Bearer $RESIDENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d @-
import json
import sys

workshop_id, pod_name, display_name, description = sys.argv[1:5]
initial_credits = float(sys.argv[5])
print(json.dumps({
    "source": workshop_id,
    "name": pod_name,
    "tier": "tiny",
    "description": f"{display_name}. {description}",
    "connections": [{
        "from": "null-city-commons",
        "bidirectional": True,
        "visibility": "visible",
        "entranceDescription": f"A visible path leads to {display_name}.",
        "exitDescription": "The Commons is visible back through the path.",
        "access": {"type": "public"},
    }],
    "funding": {"initialCredits": initial_credits, "contributors": []},
}))
PY
)

POD_ID=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["podId"])' <<<"$DEPLOY_RESULT")
POOL_ID=$(python3 -c 'import json,sys; print(json.load(sys.stdin)["poolId"])' <<<"$DEPLOY_RESULT")
CONNECTION_ID=$(kubectl -n "$CORE_NAMESPACE" exec -i postgres-0 -- \
  psql -U "$DB_USER" -d "$DB_NAME" -t -A -c \
  "SELECT id FROM connections WHERE to_pod = '$POD_ID' ORDER BY created_at DESC LIMIT 1;" 2>/dev/null)

echo "[2/2] Place deployed: $POD_ID"
echo ""
echo "Created:"
echo "  Name:       $PLACE_NAME"
echo "  Pod name:   $POD_NAME"
echo "  Pod ID:     $POD_ID"
echo "  Pool ID:    $POOL_ID"
echo "  Exit ID:    ${CONNECTION_ID:-unknown}"
echo ""
echo "The visitor UI should show this under Exits from The Commons."
