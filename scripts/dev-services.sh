#!/usr/bin/env bash
set -euo pipefail

export DATABASE_URL="${DATABASE_URL:-postgresql://nullcity:CHANGE_ME_IN_PRODUCTION@localhost:5432/nullcity}"
export NATS_URL="${NATS_URL:-nats://localhost:4222}"

pids=()

cleanup() {
  echo ""
  echo "Shutting down services..."
  for pid in "${pids[@]}"; do
    kill "$pid" 2>/dev/null || true
  done
  wait
  echo "All services stopped."
}

trap cleanup EXIT INT TERM

echo "Starting City API..."
bun run dev:api &
pids+=($!)

echo "Starting City Controller..."
bun run dev:controller &
pids+=($!)

echo "Starting Portal Gateway..."
bun run dev:portal &
pids+=($!)

echo "Starting Webapp..."
bun run dev:web &
pids+=($!)

echo ""
echo "All services running. Press Ctrl+C to stop."
wait
