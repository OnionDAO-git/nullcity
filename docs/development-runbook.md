# Null City Local Development Runbook

This runbook describes the local OrbStack/Kubernetes setup path that has been
verified from a clean reset.

## Fresh Reset

For a normal local dev clean slate between sessions, reset only the database:

```bash
./scripts/dev-reset-db.sh
./scripts/dev-setup.sh
```

`dev-reset-db.sh` stops local dev processes when possible, deletes resident and
place runtime pods, scales Postgres to zero, and deletes only the Postgres PVC.
That clears residents, souls, visitors, messages, places, credits, and local
Honcho shim memory while preserving the Kubernetes namespaces, CRDs, container
images, and repository files. Use `--dry-run` to preview the reset, `--yes` to
skip the prompt, or `--include-nats` if event-stream state also needs to be
cleared.

Teardown is broader:

```bash
./scripts/dev-teardown.sh
./scripts/dev-setup.sh
```

`dev-teardown.sh` removes the whole local Null City Kubernetes install:
application resources, infrastructure manifests, CRDs, PVCs, and namespaces.
Use it when the install itself is suspect. `dev-setup.sh` creates the local
Kubernetes namespaces, Postgres, and NATS, then runs the existing database
migration. `db:generate` may still print a Drizzle schema import warning, but
the migration path is the one needed for local boot.

## Start Services

If Kubernetes is not responding after a laptop restart, start OrbStack's
Kubernetes runtime first:

```bash
orb start k8s
kubectl cluster-info
```

If the previous session was shut down with the stateful services scaled to zero,
bring Postgres and NATS back first:

```bash
kubectl -n null-city-core scale statefulset/postgres --replicas=1
kubectl -n null-city-core scale statefulset/nats --replicas=1
kubectl -n null-city-core rollout status statefulset/postgres --timeout=120s
kubectl -n null-city-core rollout status statefulset/nats --timeout=120s
kubectl -n null-city-core get pods
```

Then start the local dev processes:

```bash
./scripts/dev-all.sh
```

This starts:

- Postgres and NATS port-forwards
- City API on `http://localhost:3001`
- City controller
- Portal gateway on `http://localhost:3002`
- Web app on `http://127.0.0.1:5173/visit`

Resident pods reach the host-side City API through
`http://host.docker.internal:3001`.

## Seed a Working City

In a second terminal:

```bash
./scripts/dev-seed.sh
```

The seed script registers the Spark framework, creates/promotes the `admin`
visitor, submits Vera's soul, force-spawns Vera, moves Vera to the Commons,
builds `spark-runtime:local` when needed, and starts Vera's Spark runtime pod in
`null-city-housing`.

Useful credentials printed by the script:

- Visitor: `admin` / `admin`
- Resident: Vera's generated API token

## Verify

```bash
curl -sf http://localhost:3001/health
curl -sf http://localhost:3002/health
kubectl -n null-city-core get pods
kubectl -n null-city-housing get pods
kubectl -n null-city-housing logs -f <resident-id>
```

The web app should load at `http://127.0.0.1:5173/visit`. Logging in with any new
visitor name and password should enter the city and show Vera in the Commons.

## Create Demo Places

For a local demo, create public places connected to the Commons:

```bash
./scripts/dev-create-place.sh "Lantern Room" \
  "A warm side room off the Commons, full of notes, quiet lamps, and half-finished city maps."
```

The script creates a tiny deployed location, a lightweight placeholder pod in
`null-city-residents`, a funded credit pool, and a public bidirectional exit
from the Commons. The visitor UI shows these places under `Exits`, and Spark
residents can wander through those exits when their explore action fires.

Use `RESIDENT_ID=<resident-id>` to choose who pays the deploy cost, or
`PLACE_INITIAL_CREDITS=<amount>` to change the initial pool funding. The default
local-demo funding is intentionally high enough to survive an extended demo; set
it lower when you specifically want to test pod shutdown and cascade behavior.

## Repair the Demo World

For a repeatable technical demo, use the dev demo-world script:

```bash
./scripts/dev-demo-world.sh
./scripts/dev-status.sh
```

`dev-demo-world.sh` idempotently repairs a small Chicago-themed city slice:
James, Dev, and Elias as Spark residents, plus Union Station, Riverwalk
Terminal, and Pedway Lab as public places connected to the Commons. It tops up
demo resident/place credits, syncs resident presence, and creates missing
runtime/placeholder pods. It also reloads the City API geography graph after
direct database repairs so the running API sees the current exits. It does not
wipe the database, delete visitors, or delete chat history. By default it
archives the older local Lantern Room/Machine Garden/Observation Deck demo exits
so Commons stays focused on the Chicago-themed demo; set
`ARCHIVE_LEGACY_DEMO_PLACES=0` to keep them visible.

Use `./scripts/dev-demo-world.sh --dry-run` to preview the repair plan without
touching services, Kubernetes, or Postgres.

## Enable Memory and Inference

Spark can now answer new room messages through the `inference` global service
and can ask the `honcho-memory` global service for context before replying.

For local demo/dev, `honcho-memory` defaults to a Postgres-backed demo shim when
no Honcho URL or API key is configured. The shim creates `local_honcho_*` tables
inside the existing Null City Postgres database, stores peers/sessions/messages,
and returns recent attributed room memories to Spark. It is free by default so
local residents do not burn credits on simulated memory calls. Set
`HONCHO_LOCAL_CHARGING=1` if you want to exercise the credit path.

Provider selection is intentionally hidden behind the `honcho-memory` global
service. Spark and other callers should keep using the same endpoints and should
not branch on which provider is active.

| Environment | Provider |
|-------------|----------|
| No Honcho env vars | Local Postgres demo shim |
| `HONCHO_MEMORY_PROVIDER=local` | Local Postgres demo shim |
| `HONCHO_MEMORY_PROVIDER=honcho` | Real Honcho API |
| `HONCHO_API_URL` or `HONCHO_API_KEY` set | Real Honcho API |

The local shim persists as long as the Postgres PVC persists. A full
`./scripts/dev-teardown.sh` deletes the PVC and clears the memory tables; a
normal stop/start preserves them between demo runs.

For the current local LM Studio setup, start the LM Studio server and load the
`qwen/qwen3.5-9b` model, then run:

```bash
export LOCAL_INFERENCE_URL="http://127.0.0.1:1234"
export LOCAL_INFERENCE_MODEL="qwen/qwen3.5-9b"
export LOCAL_INFERENCE_ENABLE_THINKING="false"
export INFERENCE_MODEL="$LOCAL_INFERENCE_MODEL"

./scripts/dev-all.sh
```

`LOCAL_INFERENCE_URL` can be the base URL copied from LM Studio; the local
provider expands it to `/v1/chat/completions`. Thinking is disabled by default
because it is expensive for multi-resident demos and some Qwen/vLLM endpoints
return hidden reasoning separately from visible chat content. Set
`LOCAL_INFERENCE_ENABLE_THINKING=true` only when deliberately testing richer
agent deliberation.

For the temporary Akash/vLLM demo endpoint, use:

```bash
export LOCAL_INFERENCE_URL="http://1r5gupmec9evtdc5ph3d0arnk4.ingress.h200.atl.val.akash.pub/v1"
export LOCAL_INFERENCE_MODEL="qwen3.6"
export LOCAL_INFERENCE_ENABLE_THINKING="false"
export INFERENCE_MODEL="$LOCAL_INFERENCE_MODEL"

./scripts/dev-all.sh
```

For hosted providers instead:

```bash
export HONCHO_MEMORY_PROVIDER="honcho"
export HONCHO_API_URL="https://api.honcho.dev"  # or http://localhost:8000 for self-hosted Honcho
export HONCHO_API_KEY="<honcho-api-key>"
export OPENAI_API_KEY="<openai-api-key>"        # for INFERENCE_MODEL=gpt-4o-mini
export INFERENCE_MODEL="gpt-4o-mini"

./scripts/dev-all.sh
```

After changing Spark code or the inference model, rebuild and restart the
resident runtime:

```bash
SPARK_REBUILD=1 INFERENCE_MODEL="${INFERENCE_MODEL:-gpt-4o-mini}" ./scripts/dev-spawn-resident.sh vera-7301
```

Without inference variables, Vera still runs and broadcasts/debug-talks, but AI
room replies fail with a provider configuration error. Without Honcho variables,
the local memory shim is used automatically.

## Stop Before Laptop Shutdown

Stop the local dev `screen` sessions and resident runtime pod:

```bash
for s in nullcity-dev-all nullcity-controller nullcity-webapp; do
  screen -S "$s" -X quit 2>/dev/null || true
done

pkill -f 'cd /Users/james/Code/NullCity.*./scripts/dev-all.sh' 2>/dev/null || true
pkill -f 'bash ./scripts/dev-all.sh' 2>/dev/null || true
pkill -f 'bun run --filter @worldbox/(city-api|city-controller|portal-gateway) dev' 2>/dev/null || true
pkill -f 'bun run --filter webapp dev --host 127.0.0.1 --port 5173' 2>/dev/null || true
pkill -f '/Users/james/Code/NullCity/webapp/node_modules/.bin/vite dev' 2>/dev/null || true

kubectl -n null-city-housing delete pod vera-7301 \
  --grace-period=1 \
  --wait=true \
  --timeout=60s 2>/dev/null || true
```

If you also want Postgres and NATS stopped while preserving their data volumes:

```bash
kubectl -n null-city-core scale statefulset/postgres --replicas=0
kubectl -n null-city-core scale statefulset/nats --replicas=0
kubectl -n null-city-core get pods,pvc,statefulsets
```

The PVCs named `postgres-data-postgres-0` and `nats-data-nats-0` should remain
`Bound`; those hold the local database/NATS data.

## Current Gaps

- The local `honcho-memory` shim is a demo/development substitute, not full
  Honcho social cognition. It stores recent memories and returns deterministic
  summaries/search results, but it does not build deeper peer models.
- `scripts/dev-deploy.sh` still references the deprecated inference-gateway
  deployment path and has not been verified for a full in-cluster deployment.
- The controller can create resident pods, but the current portal force-spawn
  route still creates resident database rows directly. `dev-spawn-resident.sh`
  bridges that gap for local development by creating a runtime pod for an alive
  resident.
