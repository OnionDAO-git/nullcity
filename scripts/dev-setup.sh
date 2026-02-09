#!/usr/bin/env bash
set -euo pipefail

# Null City — Dev Environment Setup
# Deploys infrastructure (postgres, nats) and CRDs to local K3s via OrbStack

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
K8S_DIR="$ROOT_DIR/k8s"

echo "=== Null City Dev Setup ==="
echo ""

# Check prerequisites
if ! command -v kubectl &> /dev/null; then
  echo "ERROR: kubectl not found. Install it or ensure OrbStack K8s is enabled."
  exit 1
fi

if ! kubectl cluster-info &> /dev/null; then
  echo "ERROR: Cannot connect to K8s cluster. Ensure OrbStack K8s is running."
  exit 1
fi

echo "[1/6] Creating namespaces..."
kubectl apply -f "$K8S_DIR/base/namespaces.yaml"

echo "[2/6] Installing CRDs..."
kubectl apply -f "$K8S_DIR/crds/residentpassport.yaml"
kubectl apply -f "$K8S_DIR/crds/deployedpod.yaml"
kubectl apply -f "$K8S_DIR/crds/creditpool.yaml"

echo "[3/6] Applying config and secrets..."
kubectl apply -f "$K8S_DIR/base/configmap.yaml"
kubectl apply -f "$K8S_DIR/base/secrets.yaml"

echo "[4/6] Deploying PostgreSQL..."
kubectl apply -f "$K8S_DIR/base/postgres.yaml"
echo "    Waiting for postgres to be ready..."
kubectl -n null-city-core rollout status statefulset/postgres --timeout=120s

echo "[5/6] Deploying NATS with JetStream..."
kubectl apply -f "$K8S_DIR/base/nats.yaml"
echo "    Waiting for NATS to be ready..."
kubectl -n null-city-core rollout status statefulset/nats --timeout=120s

echo "    Waiting for NATS stream setup job..."
kubectl -n null-city-core wait --for=condition=complete job/nats-stream-setup --timeout=60s 2>/dev/null || true

echo "[6/6] Running database migrations..."
# Port-forward postgres briefly for migrations
kubectl -n null-city-core port-forward svc/postgres 5432:5432 &
PF_PID=$!
sleep 2

cd "$ROOT_DIR"
DATABASE_URL="postgresql://nullcity:CHANGE_ME_IN_PRODUCTION@localhost:5432/nullcity" bun run db:generate 2>/dev/null || true
DATABASE_URL="postgresql://nullcity:CHANGE_ME_IN_PRODUCTION@localhost:5432/nullcity" bun run db:migrate 2>/dev/null || true

kill $PF_PID 2>/dev/null || true

echo ""
echo "=== Dev Setup Complete ==="
echo ""
echo "Infrastructure running in K8s (null-city-core namespace):"
echo "  - PostgreSQL: postgres.null-city-core.svc.cluster.local:5432"
echo "  - NATS:       nats.null-city-core.svc.cluster.local:4222"
echo ""
echo "Next steps:"
echo "  1. Start port-forwarding:  ./scripts/dev-portforward.sh"
echo "  2. Run services locally:   bun run dev:api"
echo ""
echo "Or deploy services to K8s:   kubectl apply -k k8s/dev/"
