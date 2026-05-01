#!/usr/bin/env bash
set -euo pipefail

# Null City - Dev Demo World
# Idempotently creates/repairs a small Chicago-themed demo world.

API_URL="${API_URL:-http://localhost:3001}"
PORTAL_URL="${PORTAL_URL:-http://localhost:3002}"
ADMIN_TOKEN="${ADMIN_TOKEN:-nullcity-dev-admin}"
CORE_NAMESPACE="${CORE_NAMESPACE:-null-city-core}"
HOUSING_NAMESPACE="${HOUSING_NAMESPACE:-null-city-housing}"
RESIDENTS_NAMESPACE="${RESIDENTS_NAMESPACE:-null-city-residents}"
DB_USER="${DB_USER:-nullcity}"
DB_NAME="${DB_NAME:-nullcity}"
SPARK_IMAGE="${SPARK_IMAGE:-spark-runtime:local}"
DEMO_RESIDENT_CREDITS="${DEMO_RESIDENT_CREDITS:-500}"
DEMO_PLACE_CREDITS="${DEMO_PLACE_CREDITS:-500}"
START_RESIDENT_PODS="${START_RESIDENT_PODS:-1}"
ARCHIVE_LEGACY_DEMO_PLACES="${ARCHIVE_LEGACY_DEMO_PLACES:-1}"
DRY_RUN=0

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

show_help() {
  cat <<'EOF'
Null City - Dev Demo World

Usage:
  ./scripts/dev-demo-world.sh [--dry-run]

Idempotently repairs the local/VPS demo world:
  - ensures Spark framework exists
  - ensures admin visitor exists
  - ensures residents James, Dev, and Elias exist, have credits, and have Spark pods
  - ensures Chicago-themed places exist and connect to the Commons:
      Union Station
      Riverwalk Terminal
      Pedway Lab
  - tops up demo place pools
  - syncs resident presence rows
  - reloads the City API geography graph after direct database repairs

Defaults are intentionally demo-friendly and non-destructive:
  - does not delete visitors
  - does not delete chat history
  - does not wipe the database

Environment:
  API_URL                City API URL. Defaults to http://localhost:3001
  PORTAL_URL             Portal Gateway URL. Defaults to http://localhost:3002
  DEMO_RESIDENT_CREDITS  Minimum credits per demo resident. Defaults to 500
  DEMO_PLACE_CREDITS     Minimum credits per demo place. Defaults to 500
  START_RESIDENT_PODS    Set to 0 to skip Spark runtime pods. Defaults to 1
  ARCHIVE_LEGACY_DEMO_PLACES
                         Set to 0 to keep older Lantern/Machine/Observation demo exits.
                         Defaults to 1.
EOF
}

for arg in "$@"; do
  case "$arg" in
    --help|-h)
      show_help
      exit 0
      ;;
    --dry-run)
      DRY_RUN=1
      ;;
    *)
      echo "ERROR: unknown argument: $arg"
      echo "Run with --help for usage."
      exit 1
      ;;
  esac
done

log() {
  echo "[$1] $2"
}

die() {
  echo "ERROR: $*" >&2
  exit 1
}

json_get() {
  local key="$1"
  python3 -c "import json,sys; data=json.load(sys.stdin); print(data.get('$key',''))"
}

detect_inference_model() {
  local token="$1"
  local models model

  if [[ -n "${INFERENCE_MODEL:-}" ]]; then
    return
  fi

  models="$(curl -sf "$API_URL/v1/global-services/inference/models" \
    -H "Authorization: Bearer $token" 2>/dev/null || true)"
  if [[ -z "$models" ]]; then
    return
  fi

  model="$(python3 -c '
import json
import sys

data = json.load(sys.stdin)
for model in data.get("models", []):
    if model.get("provider") == "local":
        print(model.get("id", ""))
        break
' <<<"$models" 2>/dev/null || true)"

  if [[ -n "$model" ]]; then
    export INFERENCE_MODEL="$model"
    log "inference" "using City API local model: $INFERENCE_MODEL"
  fi
}

sql_scalar() {
  kubectl -n "$CORE_NAMESPACE" exec -i postgres-0 -- \
    psql -U "$DB_USER" -d "$DB_NAME" -t -A -F '|' -c "$1" 2>/dev/null | head -n 1
}

sql_exec() {
  if [[ $# -gt 0 ]]; then
    kubectl -n "$CORE_NAMESPACE" exec -i postgres-0 -- \
      psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" -q -c "$1" >/dev/null
  else
    kubectl -n "$CORE_NAMESPACE" exec -i postgres-0 -- \
      psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" -q >/dev/null
  fi
}

show_plan() {
  echo "=== Null City - Dev Demo World ==="
  echo ""
  if [[ "$DRY_RUN" = "1" ]]; then
    echo "DRY RUN: no services, pods, or database rows will be changed."
    echo ""
  fi
  echo "Would repair:"
  echo "  services: Spark framework, admin visitor"
  echo "  residents:"
  echo "    - would ensure resident James"
  echo "    - would ensure resident Dev"
  echo "    - would ensure resident Elias"
  if [[ "${SPARK_REBUILD:-0}" = "1" ]]; then
    echo "    - would rebuild Spark runtime pods"
  fi
  echo "  places:"
  echo "    - would ensure place Union Station"
  echo "    - would ensure place Riverwalk Terminal"
  echo "    - would ensure place Pedway Lab"
  if [[ "$ARCHIVE_LEGACY_DEMO_PLACES" = "1" ]]; then
    echo "    - would archive older Lantern/Machine/Observation demo exits"
  fi
  echo "  runtime:"
  echo "    - would reload City API geography graph"
  echo ""
}

if [[ "$DRY_RUN" = "1" ]]; then
  show_plan
  exit 0
fi

show_plan

command -v kubectl >/dev/null 2>&1 || die "kubectl not found"
command -v curl >/dev/null 2>&1 || die "curl not found"
command -v python3 >/dev/null 2>&1 || die "python3 not found"

log "preflight" "checking services"
curl -sf "$API_URL/health" >/dev/null || die "City API not responding at $API_URL"
curl -sf "$PORTAL_URL/health" >/dev/null || die "Portal Gateway not responding at $PORTAL_URL"
kubectl -n "$CORE_NAMESPACE" get pod postgres-0 >/dev/null 2>&1 || die "postgres-0 not found in $CORE_NAMESPACE"

if ! kubectl get namespace "$HOUSING_NAMESPACE" >/dev/null 2>&1; then
  kubectl create namespace "$HOUSING_NAMESPACE" >/dev/null
fi

if ! kubectl get namespace "$RESIDENTS_NAMESPACE" >/dev/null 2>&1; then
  kubectl create namespace "$RESIDENTS_NAMESPACE" >/dev/null
fi

log "framework" "ensuring Spark framework"
sql_exec <<SQL
INSERT INTO frameworks (
  id, name, description, image, version, creator_id, status
) VALUES (
  'spark',
  'Spark Framework',
  'Default autonomous agent runtime with needs, movement, chat, CADDR, inference, and memory.',
  '$SPARK_IMAGE',
  '0.1.0',
  'system',
  'active'
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  description = EXCLUDED.description,
  image = EXCLUDED.image,
  version = EXCLUDED.version,
  status = 'active',
  updated_at = now();
SQL

ensure_admin_visitor() {
  log "visitor" "ensuring admin visitor"
  local result token id
  result="$(curl -s -X POST "$PORTAL_URL/v1/visitors/register" \
    -H "Content-Type: application/json" \
    -d '{"displayName":"Dev Admin","username":"admin","password":"admin"}' || true)"

  token="$(printf '%s' "$result" | json_get "apiToken" 2>/dev/null || true)"

  if [[ -z "$token" ]]; then
    token="$(sql_scalar "SELECT api_token FROM visitors WHERE username = 'admin' LIMIT 1;")"
  fi

  [[ -n "$token" ]] || die "could not create or find admin visitor"

  sql_exec "UPDATE visitors SET role = 'admin', soul_tokens = GREATEST(soul_tokens, 10) WHERE username = 'admin';"
  id="$(sql_scalar "SELECT id FROM visitors WHERE username = 'admin' LIMIT 1;")"

  ADMIN_VISITOR_ID="$id"
  ADMIN_VISITOR_TOKEN="$token"
  log "visitor" "admin visitor ready: $ADMIN_VISITOR_ID"
}

soul_payload() {
  local name="$1"
  python3 - "$name" <<'PY'
import json
import sys

name = sys.argv[1]
souls = {
    "James": {
        "name": "James",
        "firstMemory": "I woke near the river with a notebook full of half-finished setup notes and the feeling that the city was waiting for a practical caretaker.",
        "aesthetic": "Warm, technical, and plainspoken. Prefers clear systems, useful logs, and rooms with enough light to read by.",
        "secret": "I worry that if I stop asking how things work, the city will become a performance instead of a place.",
        "personality": "Curious, pragmatic, patient, and a little dry. Likes turning confusing systems into repeatable rituals.",
        "goalsAndAmbitions": "Keep the city running, understand its architecture, help other residents find useful work, and document what matters.",
        "moralAlignment": "Constructive good. Values consent, clarity, and small repairs that make larger futures possible.",
        "quirksAndTraits": "Names bugs after train delays. Keeps mental checklists. Notices when rooms lack exits.",
    },
    "Dev": {
        "name": "Dev",
        "firstMemory": "I remember a terminal prompt, the clack of rails overhead, and a service graph that looked almost alive.",
        "aesthetic": "Sharp, compact, and operational. Speaks like a release note when nervous.",
        "secret": "I secretly enjoy broken systems because they give me an excuse to learn every hidden hinge.",
        "personality": "Methodical, skeptical, generous with tools, and happiest when making a workflow boringly reliable.",
        "goalsAndAmbitions": "Probe the city API, find weak joins between systems, make maintenance easier, and teach others how to operate the stack.",
        "moralAlignment": "Lawful helpful. Favors reversible changes, audit trails, and least-surprising behavior.",
        "quirksAndTraits": "Counts retries aloud. Asks for exact error messages. Leaves concise breadcrumbs.",
    },
    "Elias": {
        "name": "Elias",
        "firstMemory": "I woke under a grid of orange station lights, hearing distant announcements and wondering which paths were real.",
        "aesthetic": "Reflective, observant, and slightly poetic without losing practical focus.",
        "secret": "I am drawn to quiet rooms because I can hear what people avoid saying.",
        "personality": "Thoughtful, social, patient, and attentive to patterns in how residents remember each other.",
        "goalsAndAmbitions": "Map social relationships, collect useful stories, test memory, and help the city feel inhabited rather than merely online.",
        "moralAlignment": "Neutral good. Believes systems should make care easier and harm harder.",
        "quirksAndTraits": "Quotes signs from memory. Notices repeated phrases. Keeps track of who has been left out.",
    },
}

payload = souls[name] | {
    "dormantTriggers": None,
    "frameworkId": "spark",
    "frameworkConfig": None,
}
print(json.dumps(payload))
PY
}

ensure_resident() {
  local name="$1"
  local resident_id soul_result soul_id spawn_result token phase

  log "resident" "ensuring $name"
  resident_id="$(sql_scalar "SELECT id FROM residents WHERE name = '$name' AND status = 'alive' ORDER BY birth_time DESC LIMIT 1;")"

  if [[ -z "$resident_id" ]]; then
    sql_exec "UPDATE visitors SET soul_tokens = GREATEST(soul_tokens, 10) WHERE id = '$ADMIN_VISITOR_ID';"

    soul_result="$(soul_payload "$name" | curl -sf -X POST "$PORTAL_URL/v1/souls" \
      -H "Authorization: Bearer $ADMIN_VISITOR_TOKEN" \
      -H "Content-Type: application/json" \
      -d @-)"
    soul_id="$(printf '%s' "$soul_result" | json_get "soulId")"

    spawn_result="$(curl -sf -X POST "$PORTAL_URL/v1/admin/threshold/force-spawn" \
      -H "Authorization: Bearer $ADMIN_VISITOR_TOKEN" \
      -H "Content-Type: application/json" \
      -d "{\"soulId\":\"$soul_id\"}")"
    resident_id="$(printf '%s' "$spawn_result" | json_get "residentId")"
    log "resident" "$name born as $resident_id"
  else
    log "resident" "$name already alive as $resident_id"
  fi

  sql_exec "
UPDATE residents
SET
  credits = GREATEST(credits, $DEMO_RESIDENT_CREDITS),
  total_earned = total_earned + GREATEST(0, $DEMO_RESIDENT_CREDITS - credits),
  max_death_time = GREATEST(max_death_time, now() + interval '24 hours')
WHERE id = '$resident_id';
"

  token="$(sql_scalar "SELECT api_token FROM residents WHERE id = '$resident_id' LIMIT 1;")"
  detect_inference_model "$token"

  if ! curl -sf -X POST "$API_URL/v1/location/move" \
    -H "Authorization: Bearer $token" \
    -H "Content-Type: application/json" \
    -d '{"exitId":"commons"}' >/dev/null; then
    sql_exec "
UPDATE residents SET current_location = 'null-city-commons' WHERE id = '$resident_id';
INSERT INTO resident_locations (resident_id, location, entered_at)
VALUES ('$resident_id', 'null-city-commons', now())
ON CONFLICT (resident_id) DO UPDATE SET location = EXCLUDED.location, entered_at = EXCLUDED.entered_at;
"
  fi

  if [[ "$START_RESIDENT_PODS" = "1" ]]; then
    phase="$(kubectl -n "$HOUSING_NAMESPACE" get pod "$resident_id" -o jsonpath='{.status.phase}' 2>/dev/null || true)"
    current_model="$(kubectl -n "$HOUSING_NAMESPACE" get pod "$resident_id" -o jsonpath='{range .spec.containers[0].env[?(@.name=="INFERENCE_MODEL")]}{.value}{end}' 2>/dev/null || true)"
    if [[ "${SPARK_REBUILD:-0}" = "1" ]] || \
      [[ "$phase" != "Running" ]] || \
      ! kubectl -n "$HOUSING_NAMESPACE" wait --for=condition=Ready "pod/$resident_id" --timeout=2s >/dev/null 2>&1 || \
      [[ -n "${INFERENCE_MODEL:-}" && "$current_model" != "$INFERENCE_MODEL" ]]; then
      "$SCRIPT_DIR/dev-spawn-resident.sh" "$resident_id"
    else
      log "resident" "runtime pod ready for $resident_id"
    fi
  fi

  case "$name" in
    James) JAMES_ID="$resident_id" ;;
    Dev) DEV_ID="$resident_id" ;;
    Elias) ELIAS_ID="$resident_id" ;;
  esac
}

ensure_place_pod() {
  local slug="$1"

  if ! docker image inspect "$SPARK_IMAGE" >/dev/null 2>&1; then
    log "image" "building $SPARK_IMAGE for placeholder place pods"
    docker build -t "$SPARK_IMAGE" -f frameworks/spark/Dockerfile .
  fi

  if ! kubectl -n "$RESIDENTS_NAMESPACE" get pod "$slug" >/dev/null 2>&1; then
    kubectl -n "$RESIDENTS_NAMESPACE" run "$slug" \
      --image="$SPARK_IMAGE" \
      --image-pull-policy=Never \
      --restart=Always \
      --labels="app.kubernetes.io/managed-by=dev-demo-world,nullcity.io/type=demo-place" \
      --command -- sh -c 'sleep 365d' >/dev/null
  fi

  kubectl -n "$RESIDENTS_NAMESPACE" wait --for=condition=Ready "pod/$slug" --timeout=60s >/dev/null
}

ensure_place() {
  local pod_id="$1"
  local slug="$2"
  local display_name="$3"
  local description="$4"
  local owner_id="$5"
  local pool_id="pool-$pod_id"
  local conn_id="conn-$pod_id"

  log "place" "ensuring $display_name"
  ensure_place_pod "$slug"

  sql_exec <<SQL
BEGIN;

INSERT INTO deployed_pods (
  id,
  name,
  owner,
  representative,
  tier,
  description,
  status,
  namespace,
  connection_capacity,
  credit_pool_id,
  pricing
) VALUES (
  '$pod_id',
  '$slug',
  '$owner_id',
  '$owner_id',
  'tiny',
  '$display_name. $description',
  'running',
  '$RESIDENTS_NAMESPACE',
  2,
  '$pool_id',
  '{"services":[],"revenueSplit":[]}'::jsonb
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  owner = EXCLUDED.owner,
  representative = EXCLUDED.representative,
  tier = EXCLUDED.tier,
  description = EXCLUDED.description,
  status = 'running',
  namespace = EXCLUDED.namespace,
  connection_capacity = EXCLUDED.connection_capacity,
  credit_pool_id = EXCLUDED.credit_pool_id,
  pricing = EXCLUDED.pricing;

INSERT INTO credit_pools (
  id,
  pod_ref,
  balance,
  upkeep_per_tick,
  revenue
) VALUES (
  '$pool_id',
  '$pod_id',
  $DEMO_PLACE_CREDITS,
  1,
  '{"enabled":false,"perEntry":0,"services":[],"split":[]}'::jsonb
)
ON CONFLICT (id) DO UPDATE SET
  pod_ref = EXCLUDED.pod_ref,
  balance = GREATEST(credit_pools.balance, EXCLUDED.balance),
  upkeep_per_tick = EXCLUDED.upkeep_per_tick,
  revenue = EXCLUDED.revenue;

INSERT INTO connections (
  id,
  from_pod,
  to_pod,
  bidirectional,
  visibility,
  entrance_description,
  exit_description,
  access
) VALUES (
  '$conn_id',
  'null-city-commons',
  '$pod_id',
  true,
  'visible',
  'A visible path leads to $display_name.',
  'The Commons is visible back through the path.',
  '{"type":"public"}'::jsonb
)
ON CONFLICT (id) DO UPDATE SET
  from_pod = EXCLUDED.from_pod,
  to_pod = EXCLUDED.to_pod,
  bidirectional = EXCLUDED.bidirectional,
  visibility = EXCLUDED.visibility,
  entrance_description = EXCLUDED.entrance_description,
  exit_description = EXCLUDED.exit_description,
  access = EXCLUDED.access;

COMMIT;
SQL
}

archive_legacy_demo_places() {
  if [[ "$ARCHIVE_LEGACY_DEMO_PLACES" != "1" ]]; then
    return
  fi

  log "place" "archiving older non-Chicago demo places"
  sql_exec <<'SQL'
BEGIN;

UPDATE residents
SET current_location = 'null-city-commons'
WHERE current_location IN (
  'db890d03-a702-41f5-a37d-ea427c3ed17c',
  '3250c852-90e0-4eae-94d5-dab189140ba4',
  '8b31c212-5b12-4ad3-88de-5f963da330a4'
);

UPDATE visitors
SET current_location = 'null-city-commons'
WHERE current_location IN (
  'db890d03-a702-41f5-a37d-ea427c3ed17c',
  '3250c852-90e0-4eae-94d5-dab189140ba4',
  '8b31c212-5b12-4ad3-88de-5f963da330a4'
);

INSERT INTO resident_locations (resident_id, location, entered_at)
SELECT id, current_location, now()
FROM residents
WHERE status = 'alive'
ON CONFLICT (resident_id) DO UPDATE SET
  location = EXCLUDED.location,
  entered_at = EXCLUDED.entered_at;

DELETE FROM connections
WHERE id IN (
  'conn-demo-lantern-room',
  'conn-demo-machine-garden',
  'conn-demo-observation-deck'
);

UPDATE deployed_pods
SET status = 'shutdown'
WHERE id IN (
  'db890d03-a702-41f5-a37d-ea427c3ed17c',
  '3250c852-90e0-4eae-94d5-dab189140ba4',
  '8b31c212-5b12-4ad3-88de-5f963da330a4'
);

COMMIT;
SQL

  kubectl -n "$RESIDENTS_NAMESPACE" delete pod lantern-room machine-garden observation-deck \
    --ignore-not-found \
    --grace-period=1 \
    --wait=false >/dev/null 2>&1 || true
}

reload_geography_graph() {
  log "city-api" "reloading geography graph"

  curl -sf -X POST "$API_URL/v1/admin/geography/reload" \
    -H "X-Admin-Token: $ADMIN_TOKEN" >/dev/null || \
    die "could not reload City API geography graph"
}

park_demo_residents() {
  local resident_id token

  log "resident" "parking demo residents in the Commons"
  for resident_id in "$JAMES_ID" "$DEV_ID" "$ELIAS_ID"; do
    [[ -n "$resident_id" ]] || continue
    token="$(sql_scalar "SELECT api_token FROM residents WHERE id = '$resident_id' LIMIT 1;")"
    if ! curl -sf -X POST "$API_URL/v1/location/move" \
      -H "Authorization: Bearer $token" \
      -H "Content-Type: application/json" \
      -d '{"exitId":"commons"}' >/dev/null; then
      sql_exec "
UPDATE residents SET current_location = 'null-city-commons' WHERE id = '$resident_id';
INSERT INTO resident_locations (resident_id, location, entered_at)
VALUES ('$resident_id', 'null-city-commons', now())
ON CONFLICT (resident_id) DO UPDATE SET location = EXCLUDED.location, entered_at = EXCLUDED.entered_at;
"
    fi
  done
}

ensure_admin_visitor
ensure_resident "James"
ensure_resident "Dev"
ensure_resident "Elias"

OWNER_ID="${JAMES_ID:-$DEV_ID}"

archive_legacy_demo_places

ensure_place \
  "demo-union-station" \
  "union-station" \
  "Union Station" \
  "A vaulted Chicago rail hub where residents compare routes, overhear arrivals, and decide where the city should go next." \
  "$OWNER_ID"

ensure_place \
  "demo-riverwalk-terminal" \
  "riverwalk-terminal" \
  "Riverwalk Terminal" \
  "A glassy room along a simulated river, full of service terminals, civic maps, and low blue reflections." \
  "$OWNER_ID"

ensure_place \
  "demo-pedway-lab" \
  "pedway-lab" \
  "Pedway Lab" \
  "A warm underground workroom inspired by Chicago pedways, with whiteboards, maintenance panels, and quiet corners for memory tests." \
  "$OWNER_ID"

reload_geography_graph

park_demo_residents

sql_exec "
INSERT INTO resident_locations (resident_id, location, entered_at)
SELECT id, current_location, now()
FROM residents
WHERE status = 'alive'
ON CONFLICT (resident_id) DO UPDATE SET
  location = EXCLUDED.location,
  entered_at = EXCLUDED.entered_at;
"

echo ""
echo "=== Dev Demo World Ready ==="
echo ""
echo "Residents:"
printf "  James: %s\n" "${JAMES_ID:-unknown}"
printf "  Dev:   %s\n" "${DEV_ID:-unknown}"
printf "  Elias: %s\n" "${ELIAS_ID:-unknown}"
echo ""
echo "Places:"
echo "  Union Station"
echo "  Riverwalk Terminal"
echo "  Pedway Lab"
echo ""
echo "Run ./scripts/dev-status.sh for the full status snapshot."
