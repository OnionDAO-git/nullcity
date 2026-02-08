#!/usr/bin/env bash
set -euo pipefail

# Null City — Tear down dev environment

echo "=== Null City Dev Teardown ==="
echo ""

read -p "This will delete ALL Null City resources from K8s. Continue? [y/N] " -n 1 -r
echo ""

if [[ ! $REPLY =~ ^[Yy]$ ]]; then
  echo "Aborted."
  exit 0
fi

echo "Deleting services..."
kubectl delete -k k8s/dev/ --ignore-not-found 2>/dev/null || true

echo "Deleting infrastructure..."
kubectl delete -f k8s/base/nats.yaml --ignore-not-found 2>/dev/null || true
kubectl delete -f k8s/base/postgres.yaml --ignore-not-found 2>/dev/null || true
kubectl delete -f k8s/base/secrets.yaml --ignore-not-found 2>/dev/null || true
kubectl delete -f k8s/base/configmap.yaml --ignore-not-found 2>/dev/null || true

echo "Deleting CRDs..."
kubectl delete -f k8s/crds/ --ignore-not-found 2>/dev/null || true

echo "Deleting PVCs..."
kubectl -n null-city-core delete pvc --all --ignore-not-found 2>/dev/null || true

echo "Deleting namespaces..."
kubectl delete namespace null-city-housing --ignore-not-found 2>/dev/null || true
kubectl delete namespace null-city-commons --ignore-not-found 2>/dev/null || true
kubectl delete namespace null-city-core --ignore-not-found 2>/dev/null || true

echo ""
echo "=== Teardown Complete ==="
