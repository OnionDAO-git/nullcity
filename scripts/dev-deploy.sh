#!/usr/bin/env bash
set -euo pipefail

# Null City — Build and deploy ALL services to K8s
# Uses OrbStack's built-in image loading (no registry push needed)

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"

echo "=== Null City — Build & Deploy to K8s ==="
echo ""

# Build container images
echo "[1/5] Building city-api image..."
docker build -t null-city/city-api:dev -f "$ROOT_DIR/services/city-api/Dockerfile" "$ROOT_DIR"

echo "[2/5] Building city-controller image..."
docker build -t null-city/city-controller:dev -f "$ROOT_DIR/services/city-controller/Dockerfile" "$ROOT_DIR"

echo "[3/5] Building inference-gateway image..."
docker build -t null-city/inference-gateway:dev -f "$ROOT_DIR/services/inference-gateway/Dockerfile" "$ROOT_DIR"

echo "[4/5] Building portal-gateway image..."
docker build -t null-city/portal-gateway:dev -f "$ROOT_DIR/services/portal-gateway/Dockerfile" "$ROOT_DIR"

echo "[5/5] Deploying to K8s via kustomize..."
kubectl apply -k "$ROOT_DIR/k8s/dev/"

echo ""
echo "Waiting for rollouts..."
kubectl -n null-city-core rollout status deployment/city-api --timeout=120s
kubectl -n null-city-core rollout status deployment/city-controller --timeout=120s
kubectl -n null-city-core rollout status deployment/inference-gateway --timeout=120s
kubectl -n null-city-core rollout status deployment/portal-gateway --timeout=120s

echo ""
echo "=== All services deployed ==="
echo ""
echo "Services in null-city-core namespace:"
kubectl -n null-city-core get pods
echo ""
echo "Access city-api: kubectl -n null-city-core port-forward svc/city-api 3000:3000"
