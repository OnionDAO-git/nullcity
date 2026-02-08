FROM oven/bun:1-alpine AS base
WORKDIR /app

# ─── Install Dependencies ───
FROM base AS deps
COPY package.json bun.lockb ./
# Copy workspace package manifests for resolution
COPY packages/types/package.json packages/types/package.json
COPY packages/db/package.json packages/db/package.json
COPY packages/events/package.json packages/events/package.json
COPY services/city-controller/package.json services/city-controller/package.json
RUN bun install --frozen-lockfile

# ─── Build ───
FROM base AS runner
COPY --from=deps /app/node_modules ./node_modules
COPY . .

WORKDIR /app/services/city-controller

# Health check: the controller logs to stdout, so we just check the process
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD pgrep -f "bun.*index.ts" > /dev/null || exit 1

CMD ["bun", "src/index.ts"]
