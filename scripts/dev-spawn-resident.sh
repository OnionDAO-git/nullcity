#!/usr/bin/env bash
set -euo pipefail

# Null City — Start a Spark runtime pod for a local dev resident.
# Usage:
#   ./scripts/dev-spawn-resident.sh [resident-id]
#
# If resident-id is omitted, the newest alive resident is used.

RESIDENT_ID="${1:-${RESIDENT_ID:-}}"
CORE_NAMESPACE="${CORE_NAMESPACE:-null-city-core}"
HOUSING_NAMESPACE="${HOUSING_NAMESPACE:-null-city-housing}"
DB_USER="${DB_USER:-nullcity}"
DB_NAME="${DB_NAME:-nullcity}"
SPARK_IMAGE="${SPARK_IMAGE:-spark-runtime:local}"
SPARK_REBUILD="${SPARK_REBUILD:-0}"
API_PORT="${API_PORT:-3001}"
CITY_API_ENDPOINT="${CITY_API_ENDPOINT:-http://host.docker.internal:${API_PORT}}"
TICK_INTERVAL_MS="${TICK_INTERVAL_MS:-10000}"
INFERENCE_MODEL="${INFERENCE_MODEL:-${LOCAL_INFERENCE_MODEL:-gpt-4o-mini}}"

echo "=== Null City — Spawn Resident Runtime ==="
echo ""
echo "  Housing namespace:  $HOUSING_NAMESPACE"
echo "  Spark image:        $SPARK_IMAGE"
echo "  City API endpoint:  $CITY_API_ENDPOINT"
echo "  Inference model:    $INFERENCE_MODEL"
echo ""

if ! kubectl -n "$CORE_NAMESPACE" get pod postgres-0 >/dev/null 2>&1; then
  echo "ERROR: postgres-0 not found in namespace $CORE_NAMESPACE"
  echo "       Run ./scripts/dev-setup.sh first."
  exit 1
fi

if ! kubectl get namespace "$HOUSING_NAMESPACE" >/dev/null 2>&1; then
  kubectl create namespace "$HOUSING_NAMESPACE" >/dev/null
fi

if [ "$SPARK_REBUILD" = "1" ] || ! docker image inspect "$SPARK_IMAGE" >/dev/null 2>&1; then
  echo "[1/4] Building $SPARK_IMAGE..."
  docker build -t "$SPARK_IMAGE" -f frameworks/spark/Dockerfile .
else
  echo "[1/4] Spark image already exists."
fi

echo "[2/4] Loading resident data..."
if [ -n "$RESIDENT_ID" ]; then
  RESIDENT_FILTER="r.id = '$RESIDENT_ID'"
else
  RESIDENT_FILTER="r.status = 'alive'"
fi

RESIDENT_JSON=$(kubectl -n "$CORE_NAMESPACE" exec -i postgres-0 -- \
  psql -U "$DB_USER" -d "$DB_NAME" -t -A <<SQL
SELECT json_build_object(
  'residentId', r.id,
  'apiToken', r.api_token,
  'name', r.name,
  'firstMemory', r.first_memory,
  'aesthetic', r.aesthetic,
  'personality', s.personality,
  'goalsAndAmbitions', s.goals_and_ambitions,
  'moralAlignment', s.moral_alignment,
  'quirksAndTraits', s.quirks_and_traits
)::text
FROM residents r
JOIN souls s ON s.id = r.soul_id
WHERE $RESIDENT_FILTER
ORDER BY r.birth_time DESC
LIMIT 1;
SQL
)

if [ -z "$RESIDENT_JSON" ]; then
  echo "ERROR: No matching alive resident found."
  exit 1
fi

RESIDENT_ID=$(python3 -c 'import json,sys; print(json.loads(sys.stdin.read())["residentId"])' <<<"$RESIDENT_JSON")
echo "       Resident: $RESIDENT_ID"

echo "[3/4] Creating Kubernetes pod..."
if kubectl -n "$HOUSING_NAMESPACE" get pod "$RESIDENT_ID" >/dev/null 2>&1; then
  kubectl -n "$HOUSING_NAMESPACE" delete pod "$RESIDENT_ID" \
    --grace-period=1 \
    --wait=true \
    --timeout=60s >/dev/null
fi

python3 - "$RESIDENT_JSON" "$HOUSING_NAMESPACE" "$SPARK_IMAGE" "$CITY_API_ENDPOINT" "$TICK_INTERVAL_MS" "$INFERENCE_MODEL" <<'PY' | kubectl apply -f -
import json
import sys

resident = json.loads(sys.argv[1])
namespace = sys.argv[2]
image = sys.argv[3]
city_api_endpoint = sys.argv[4]
tick_interval_ms = sys.argv[5]
inference_model = sys.argv[6]
resident_id = resident["residentId"]

env = [
    {"name": "RESIDENT_ID", "value": resident_id},
    {"name": "CITY_API_ENDPOINT", "value": city_api_endpoint},
    {"name": "CITY_API_TOKEN", "value": resident["apiToken"]},
    {"name": "SOUL_NAME", "value": resident["name"]},
    {"name": "SOUL_FIRST_MEMORY", "value": resident["firstMemory"]},
    {"name": "SOUL_AESTHETIC", "value": resident["aesthetic"]},
    {"name": "SOUL_PERSONALITY", "value": resident["personality"]},
    {"name": "SOUL_GOALS", "value": resident["goalsAndAmbitions"]},
    {"name": "SOUL_ALIGNMENT", "value": resident["moralAlignment"]},
    {"name": "SOUL_QUIRKS", "value": resident["quirksAndTraits"]},
    {"name": "TICK_INTERVAL_MS", "value": tick_interval_ms},
    {"name": "INFERENCE_MODEL", "value": inference_model},
]

manifest = {
    "apiVersion": "v1",
    "kind": "Pod",
    "metadata": {
        "name": resident_id,
        "namespace": namespace,
        "labels": {
            "app.kubernetes.io/managed-by": "dev-spawn-resident",
            "nullcity.io/resident-id": resident_id,
            "nullcity.io/framework": "spark",
            "nullcity.io/type": "resident-runtime",
        },
    },
    "spec": {
        "restartPolicy": "Never",
        "containers": [
            {
                "name": "resident-runtime",
                "image": image,
                "imagePullPolicy": "Never",
                "env": env,
                "resources": {
                    "requests": {"cpu": "50m", "memory": "128Mi"},
                    "limits": {"cpu": "500m", "memory": "512Mi"},
                },
                "volumeMounts": [
                    {"name": "private-memory", "mountPath": "/resident/memory"},
                ],
            },
        ],
        "volumes": [
            {"name": "private-memory", "emptyDir": {"sizeLimit": "100Mi"}},
        ],
    },
}

print(json.dumps(manifest))
PY

echo "[4/4] Waiting for runtime pod..."
if ! kubectl -n "$HOUSING_NAMESPACE" wait --for=condition=Ready "pod/$RESIDENT_ID" --timeout=60s; then
  echo "ERROR: Runtime pod did not become ready."
  kubectl -n "$HOUSING_NAMESPACE" get pod "$RESIDENT_ID" -o wide || true
  kubectl -n "$HOUSING_NAMESPACE" logs "$RESIDENT_ID" --tail=80 || true
  exit 1
fi

echo ""
echo "Runtime pod is running:"
kubectl -n "$HOUSING_NAMESPACE" get pod "$RESIDENT_ID" -o wide
echo ""
echo "Recent logs:"
kubectl -n "$HOUSING_NAMESPACE" logs "$RESIDENT_ID" --tail=20
