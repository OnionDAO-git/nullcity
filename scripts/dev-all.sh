#!/usr/bin/env bash
set -euo pipefail

# Null City — Run local dev services in one terminal
# Port-forward + City API + Controller + Portal Gateway + Web App

echo "=== Null City — All Services ==="
echo ""
echo "  City API:             http://localhost:${API_PORT:-3001}"
echo "  Portal Gateway:       http://localhost:${PORTAL_PORT:-3002}"
echo "  Web App:              http://${WEB_HOST:-127.0.0.1}:${WEB_PORT:-5173}/visit"
echo "  PostgreSQL:           localhost:5432 (via K8s port-forward)"
echo "  NATS:                 localhost:4222 (via K8s port-forward)"
echo "  Resident pod API URL: ${CITY_API_ENDPOINT:-http://host.docker.internal:${API_PORT:-3001}}"
echo ""
echo "Press Ctrl+C to stop everything."
echo ""

cleanup() {
  echo ""
  echo "Stopping all services..."
  kill $(jobs -p) 2>/dev/null || true
  wait 2>/dev/null || true
  echo "Done."
  exit 0
}
trap cleanup SIGINT SIGTERM

# ─── Port Forwarding ───
kubectl -n null-city-core port-forward svc/postgres 5432:5432 &
kubectl -n null-city-core port-forward svc/nats 4222:4222 8222:8222 &
sleep 2

export DATABASE_URL="${DATABASE_URL:-postgresql://nullcity:CHANGE_ME_IN_PRODUCTION@localhost:5432/nullcity}"
export NATS_URL="${NATS_URL:-nats://localhost:4222}"
export ADMIN_TOKEN="${ADMIN_TOKEN:-nullcity-dev-admin}"
export CITY_API_ENDPOINT="${CITY_API_ENDPOINT:-http://host.docker.internal:${API_PORT:-3001}}"

# ─── City API ───
PORT="${API_PORT:-3001}" bun run dev:api &

# ─── Controller ───
bun run dev:controller &

# ─── Portal Gateway ───
PORT="${PORTAL_PORT:-3002}" bun run dev:portal &

# ─── Web App ───
bun run dev:web -- --host "${WEB_HOST:-127.0.0.1}" --port "${WEB_PORT:-5173}" &

echo ""
echo "All services started. Watching for changes (hot reload active)."
echo ""

wait
