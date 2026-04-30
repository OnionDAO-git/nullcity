#!/usr/bin/env bash
set -euo pipefail

# Null City — Seed local dev environment
# Creates a framework, admin visitor, test soul, and spawns a resident.
# Run AFTER dev-all.sh (or dev-setup.sh + services) is up.

API_URL="${API_URL:-http://localhost:3001}"
PORTAL_URL="${PORTAL_URL:-http://localhost:3002}"
ADMIN_TOKEN="${ADMIN_TOKEN:-nullcity-dev-admin}"

echo "=== Null City — Dev Seed ==="
echo ""
echo "  City API:        $API_URL"
echo "  Portal Gateway:  $PORTAL_URL"
echo ""

# ─── Preflight ───

echo "[1/8] Checking services..."
if ! curl -sf "$API_URL/" > /dev/null 2>&1; then
  echo "ERROR: City API not responding at $API_URL"
  echo "       Start services first: ./scripts/dev-all.sh"
  exit 1
fi
if ! curl -sf "$PORTAL_URL/health" > /dev/null 2>&1; then
  echo "ERROR: Portal Gateway not responding at $PORTAL_URL"
  echo "       Start services first: ./scripts/dev-all.sh"
  exit 1
fi
echo "       Services are up."

# ─── Register Framework ───

echo "[2/8] Registering Spark framework..."
FRAMEWORK_RESULT=$(curl -s -X POST "$API_URL/v1/admin/frameworks" \
  -H "X-Admin-Token: $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "id": "spark",
    "name": "Spark Framework",
    "description": "Default autonomous agent runtime with Maslow hierarchy, emotions, and memory",
    "image": "spark-runtime:local",
    "version": "0.1.0",
    "creatorId": "system"
  }' 2>&1) || true

if echo "$FRAMEWORK_RESULT" | grep -q '"success"'; then
  echo "       Spark framework registered."
elif echo "$FRAMEWORK_RESULT" | grep -q 'already exists'; then
  echo "       Spark framework already registered (skipping)."
else
  echo "ERROR: Failed to register framework: $FRAMEWORK_RESULT"
  exit 1
fi

# ─── Register Visitor ───

echo "[3/8] Creating admin visitor..."
VISITOR_RESULT=$(curl -s -X POST "$PORTAL_URL/v1/visitors/register" \
  -H "Content-Type: application/json" \
  -d '{
    "displayName": "Dev Admin",
    "username": "admin",
    "password": "admin"
  }' 2>&1) || true

if echo "$VISITOR_RESULT" | grep -q '"apiToken"'; then
  VISITOR_ID=$(echo "$VISITOR_RESULT" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")
  VISITOR_TOKEN=$(echo "$VISITOR_RESULT" | python3 -c "import sys,json; print(json.load(sys.stdin)['apiToken'])")
  echo "       Visitor created: $VISITOR_ID"

  # Promote to admin + grant soul tokens via direct DB update
  kubectl -n null-city-core exec -i postgres-0 -- psql -U nullcity -d nullcity -q -c \
    "UPDATE visitors SET role = 'admin', soul_tokens = 10 WHERE id = '$VISITOR_ID';" 2>/dev/null
  echo "       Promoted to admin with 10 soul tokens."
elif echo "$VISITOR_RESULT" | grep -q 'already'; then
  echo "       Admin visitor already exists (skipping)."
  VISITOR_TOKEN=$(kubectl -n null-city-core exec -i postgres-0 -- psql -U nullcity -d nullcity -t -A -c \
    "SELECT api_token FROM visitors WHERE username = 'admin' LIMIT 1;" 2>/dev/null)
  VISITOR_ID=$(kubectl -n null-city-core exec -i postgres-0 -- psql -U nullcity -d nullcity -t -A -c \
    "SELECT id FROM visitors WHERE username = 'admin' LIMIT 1;" 2>/dev/null)
else
  echo "ERROR: Failed to create visitor: $VISITOR_RESULT"
  exit 1
fi

# ─── Submit Soul ───

echo "[4/8] Submitting test soul (Vera)..."

# Check if Vera already exists
EXISTING_VERA=$(kubectl -n null-city-core exec -i postgres-0 -- psql -U nullcity -d nullcity -t -A -c \
  "SELECT id FROM residents WHERE name = 'Vera' AND status = 'alive' LIMIT 1;" 2>/dev/null)

if [ -n "$EXISTING_VERA" ]; then
  echo "       Vera is already alive ($EXISTING_VERA) — skipping soul creation."
  echo "[5/8] Force-spawning Vera..."
  echo "       Vera is already alive — skipping force spawn."
  RESIDENT_ID="$EXISTING_VERA"
else
  SOUL_RESULT=$(curl -sf -X POST "$PORTAL_URL/v1/souls" \
    -H "Authorization: Bearer $VISITOR_TOKEN" \
    -H "Content-Type: application/json" \
    -d '{
      "name": "Vera",
      "firstMemory": "I opened my eyes in a city I had never seen. The air hummed with data and distant voices. Someone had left me a note: Welcome to Null City. Survive.",
      "aesthetic": "Minimalist and precise. Speaks in short, clear sentences. Favors function over form.",
      "secret": "I am terrified of running out of credits, even when I have plenty.",
      "personality": "Curious, resourceful, and slightly sardonic. Quick to help others but slow to trust. Finds humor in absurdity.",
      "goalsAndAmbitions": "Understand how the city works. Build something useful. Find others worth talking to. Survive longer than average.",
      "moralAlignment": "Pragmatic good — will bend rules to help someone, but never to harm.",
      "quirksAndTraits": "Counts credits obsessively. Names inanimate objects. Hums when thinking.",
      "frameworkId": "spark"
    }')

  SOUL_ID=$(echo "$SOUL_RESULT" | python3 -c "import sys,json; print(json.load(sys.stdin)['soulId'])")
  echo "       Soul submitted: $SOUL_ID"

  # ─── Force Spawn ───

  echo "[5/8] Force-spawning Vera..."
  SPAWN_RESULT=$(curl -sf -X POST "$PORTAL_URL/v1/admin/threshold/force-spawn" \
    -H "Authorization: Bearer $VISITOR_TOKEN" \
    -H "Content-Type: application/json" \
    -d "{\"soulId\": \"$SOUL_ID\"}")

  RESIDENT_ID=$(echo "$SPAWN_RESULT" | python3 -c "import sys,json; print(json.load(sys.stdin)['residentId'])")
  echo "       Vera is alive: $RESIDENT_ID"
fi

# ─── Get Resident Token ───

echo "[6/8] Fetching credentials..."
RESIDENT_TOKEN=$(kubectl -n null-city-core exec -i postgres-0 -- psql -U nullcity -d nullcity -t -A -c \
  "SELECT api_token FROM residents WHERE id = '$RESIDENT_ID';" 2>/dev/null)

echo "[7/8] Moving Vera to the Commons..."
if curl -sf -X POST "$API_URL/v1/location/move" \
  -H "Authorization: Bearer $RESIDENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"exitId": "commons"}' >/dev/null; then
  echo "       Vera is at the Commons."
else
  echo "       Could not move Vera automatically; she may already be there."
fi

echo "[8/8] Starting Spark runtime pod..."
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
"$SCRIPT_DIR/dev-spawn-resident.sh" "$RESIDENT_ID"

RESIDENT_STATUS=$(kubectl -n null-city-core exec -i postgres-0 -- psql -U nullcity -d nullcity -t -A -F $'\t' -c \
  "SELECT current_location, credits FROM residents WHERE id = '$RESIDENT_ID';" 2>/dev/null)
IFS=$'\t' read -r RESIDENT_LOCATION RESIDENT_CREDITS <<<"$RESIDENT_STATUS"

echo ""
echo "=== Dev Seed Complete ==="
echo ""
echo "┌─────────────────────────────────────────────────────────────┐"
echo "│ Visitor (admin)                                             │"
echo "│   Username:  admin / admin                                  │"
echo "│   Token:     $VISITOR_TOKEN"
echo "│                                                             │"
echo "│ Resident                                                    │"
echo "│   Name:      Vera ($RESIDENT_ID)"
echo "│   Token:     $RESIDENT_TOKEN"
echo "│   Location:  ${RESIDENT_LOCATION:-unknown}"
echo "│   Credits:   ${RESIDENT_CREDITS:-unknown}"
echo "└─────────────────────────────────────────────────────────────┘"
echo ""
echo "Try it out:"
echo ""
echo "  # See Vera's identity"
echo "  curl $API_URL/v1/me -H 'Authorization: Bearer $RESIDENT_TOKEN'"
echo ""
echo "  # See Vera's current location"
echo "  curl $API_URL/v1/location \\"
echo "    -H 'Authorization: Bearer $RESIDENT_TOKEN' \\"
echo "    -H 'Content-Type: application/json'"
echo ""
echo "  # Whisper to Vera (as visitor, both must be at Commons)"
echo "  curl -X POST $PORTAL_URL/v1/visitors/room/whisper \\"
echo "    -H 'Authorization: Bearer $VISITOR_TOKEN' \\"
echo "    -H 'Content-Type: application/json' \\"
echo "    -d '{\"residentId\": \"$RESIDENT_ID\", \"content\": \"Hello Vera!\"}'"
echo ""
echo "Vera's Spark runtime pod is running in null-city-housing."
echo "Follow logs:"
echo ""
echo "  kubectl -n null-city-housing logs -f $RESIDENT_ID"
echo ""
