#!/usr/bin/env bash
set -euo pipefail

# Null City — Port Forward K8s services for local development
# Forwards postgres and nats so local bun services can connect

echo "=== Null City Port Forwarding ==="
echo ""
echo "Forwarding:"
echo "  PostgreSQL  → localhost:5432"
echo "  NATS        → localhost:4222"
echo "  NATS Monitor→ localhost:8222"
echo ""
echo "Press Ctrl+C to stop all port-forwards."
echo ""

# Trap to clean up all background processes
cleanup() {
  echo ""
  echo "Stopping port-forwards..."
  kill $(jobs -p) 2>/dev/null || true
  exit 0
}
trap cleanup SIGINT SIGTERM

# Start port-forwards in background
kubectl -n null-city-core port-forward svc/postgres 5432:5432 &
kubectl -n null-city-core port-forward svc/nats 4222:4222 8222:8222 &

echo "Port-forwards active. Services can connect to localhost."
echo ""
echo "Environment for local services:"
echo "  export DATABASE_URL='postgresql://nullcity:CHANGE_ME_IN_PRODUCTION@localhost:5432/nullcity'"
echo "  export NATS_URL='nats://localhost:4222'"
echo ""

# Wait for any background job to exit
wait
