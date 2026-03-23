#!/usr/bin/env bash
set -euo pipefail

# Null City — Run ALL services locally in one terminal
# Port-forward + City API + Portal Gateway

echo "=== Null City — All Services ==="
echo ""
echo "  City API:        http://localhost:${API_PORT:-3001}"
echo "  Portal Gateway:  http://localhost:${PORTAL_PORT:-3002}"
echo "  PostgreSQL:      localhost:5432 (via K8s port-forward)"
echo "  NATS:            localhost:4222 (via K8s port-forward)"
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

# ─── City API ───
PORT="${API_PORT:-3001}" bun run dev:api &

# ─── Portal Gateway ───
PORT="${PORTAL_PORT:-3002}" bun run dev:portal &

echo ""
echo "All services started. Watching for changes (hot reload active)."
echo ""

wait
