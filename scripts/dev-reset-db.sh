#!/usr/bin/env bash
set -euo pipefail

# Null City - Dev DB Reset
# Clears local database state without removing the whole dev installation.

CORE_NAMESPACE="${CORE_NAMESPACE:-null-city-core}"
HOUSING_NAMESPACE="${HOUSING_NAMESPACE:-null-city-housing}"
RESIDENTS_NAMESPACE="${RESIDENTS_NAMESPACE:-null-city-residents}"
POSTGRES_STATEFULSET="${POSTGRES_STATEFULSET:-postgres}"
NATS_STATEFULSET="${NATS_STATEFULSET:-nats}"
POSTGRES_PVC="${POSTGRES_PVC:-postgres-data-postgres-0}"
NATS_PVC="${NATS_PVC:-nats-data-nats-0}"
DRY_RUN=0
YES=0
INCLUDE_NATS=0
STOP_DEV_SERVICES=1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

show_help() {
  cat <<'EOF'
Null City - Dev DB Reset

Usage:
  ./scripts/dev-reset-db.sh [--dry-run] [--yes] [--include-nats] [--keep-dev-services]

Reset clears local session data while preserving the local Kubernetes install.
It stops local dev processes when possible, deletes resident/place runtime pods,
scales Postgres down, and deletes the Postgres PVC:
  postgres-data-postgres-0

This removes local database contents:
  residents, souls, visitors, messages, places, credits, local Honcho shim memory.

This does not delete repo files, CRDs, namespaces, images, or the whole local
Null City install. That broader operation is teardown:
  ./scripts/dev-teardown.sh

Options:
  --dry-run            Print what would happen without changing anything.
  --yes, -y            Skip the confirmation prompt.
  --include-nats       Also delete the NATS PVC for event-stream state.
  --keep-dev-services  Do not try to stop local dev-all/screen processes.
  --help, -h           Show this help.

After reset, recreate the database with:
  ./scripts/dev-setup.sh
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
    --yes|-y)
      YES=1
      ;;
    --include-nats)
      INCLUDE_NATS=1
      ;;
    --keep-dev-services)
      STOP_DEV_SERVICES=0
      ;;
    *)
      echo "ERROR: unknown argument: $arg" >&2
      echo "Run with --help for usage." >&2
      exit 1
      ;;
  esac
done

log() {
  echo "[$1] $2"
}

require_kubectl() {
  command -v kubectl >/dev/null 2>&1 || {
    echo "ERROR: kubectl not found" >&2
    exit 1
  }
}

show_plan() {
  echo "=== Null City - Dev DB Reset ==="
  echo ""
  if [[ "$DRY_RUN" = "1" ]]; then
    echo "DRY RUN: no services, pods, statefulsets, or PVCs will be changed."
    echo ""
  fi
  echo "Reset will:"
  if [[ "$STOP_DEV_SERVICES" = "1" ]]; then
    echo "  - stop local dev-all/screen processes if they are running"
  else
    echo "  - leave local dev services running"
  fi
  echo "  - delete resident runtime pods in $HOUSING_NAMESPACE"
  echo "  - delete place runtime pods in $RESIDENTS_NAMESPACE"
  echo "  - scale $CORE_NAMESPACE/$POSTGRES_STATEFULSET to 0"
  echo "  - would delete Postgres PVC $CORE_NAMESPACE/$POSTGRES_PVC"
  if [[ "$INCLUDE_NATS" = "1" ]]; then
    echo "  - scale $CORE_NAMESPACE/$NATS_STATEFULSET to 0"
    echo "  - delete NATS PVC $CORE_NAMESPACE/$NATS_PVC"
  fi
  echo "  - would not delete repo files, CRDs, namespaces, or container images"
  echo ""
  echo "Use ./scripts/dev-teardown.sh for a full local Kubernetes teardown."
  echo ""
}

confirm() {
  if [[ "$DRY_RUN" = "1" || "$YES" = "1" ]]; then
    return
  fi

  echo "This will permanently delete local Null City database state."
  echo "Target PVC: $CORE_NAMESPACE/$POSTGRES_PVC"
  if [[ "$INCLUDE_NATS" = "1" ]]; then
    echo "Also deleting NATS event state: $CORE_NAMESPACE/$NATS_PVC"
  fi
  read -r -p "Continue? [y/N] " reply
  if [[ ! "$reply" =~ ^[Yy]$ ]]; then
    echo "Aborted."
    exit 0
  fi
}

maybe_stop_dev_services() {
  if [[ "$STOP_DEV_SERVICES" != "1" ]]; then
    return
  fi

  log "services" "stopping local dev services if running"
  if [[ "$DRY_RUN" = "1" ]]; then
    echo "  would stop screen session nullcity-dev-all"
    echo "  would terminate dev processes started from $REPO_ROOT"
    return
  fi

  if command -v screen >/dev/null 2>&1 && screen -ls | grep -q "[.]nullcity-dev-all"; then
    screen -S nullcity-dev-all -X quit || true
  fi

  local pids
  pids="$(ps -axo pid=,command= | awk -v root="$REPO_ROOT" '
    index($0, root) > 0 &&
    ($0 ~ /scripts\/dev-all\.sh/ ||
     $0 ~ /bun run dev:/ ||
     $0 ~ /vite dev/ ||
     $0 ~ /kubectl .*port-forward/) {
      print $1
    }
  ')"

  if [[ -n "$pids" ]]; then
    # shellcheck disable=SC2086
    kill -TERM $pids 2>/dev/null || true
    sleep 2
  fi
}

delete_namespace_pods() {
  local namespace="$1"
  local label="$2"

  log "pods" "deleting $label pods in $namespace"
  if [[ "$DRY_RUN" = "1" ]]; then
    echo "  would delete all pods in $namespace"
    return
  fi

  if kubectl get namespace "$namespace" >/dev/null 2>&1; then
    kubectl -n "$namespace" delete pod --all \
      --ignore-not-found \
      --grace-period=1 \
      --wait=false >/dev/null 2>&1 || true
  fi
}

scale_statefulset_zero() {
  local namespace="$1"
  local statefulset="$2"

  log "state" "scaling $namespace/$statefulset to 0"
  if [[ "$DRY_RUN" = "1" ]]; then
    echo "  would scale statefulset/$statefulset to 0"
    return
  fi

  if kubectl -n "$namespace" get statefulset "$statefulset" >/dev/null 2>&1; then
    kubectl -n "$namespace" scale "statefulset/$statefulset" --replicas=0 >/dev/null
    kubectl -n "$namespace" rollout status "statefulset/$statefulset" --timeout=60s >/dev/null 2>&1 || true
    kubectl -n "$namespace" wait --for=delete "pod/$statefulset-0" --timeout=60s >/dev/null 2>&1 || true
  fi
}

delete_pvc() {
  local namespace="$1"
  local pvc="$2"

  log "pvc" "deleting $namespace/$pvc"
  if [[ "$DRY_RUN" = "1" ]]; then
    echo "  would delete PVC $namespace/$pvc"
    return
  fi

  kubectl -n "$namespace" delete pvc "$pvc" --ignore-not-found
}

show_plan

if [[ "$DRY_RUN" = "1" ]]; then
  exit 0
fi

confirm
require_kubectl

maybe_stop_dev_services
delete_namespace_pods "$HOUSING_NAMESPACE" "resident runtime"
delete_namespace_pods "$RESIDENTS_NAMESPACE" "place runtime"
scale_statefulset_zero "$CORE_NAMESPACE" "$POSTGRES_STATEFULSET"
delete_pvc "$CORE_NAMESPACE" "$POSTGRES_PVC"

if [[ "$INCLUDE_NATS" = "1" ]]; then
  scale_statefulset_zero "$CORE_NAMESPACE" "$NATS_STATEFULSET"
  delete_pvc "$CORE_NAMESPACE" "$NATS_PVC"
fi

echo ""
echo "=== Dev DB Reset Complete ==="
echo ""
echo "Next clean start:"
echo "  ./scripts/dev-setup.sh"
echo "  ./scripts/dev-all.sh"
echo "  ./scripts/dev-demo-world.sh"
