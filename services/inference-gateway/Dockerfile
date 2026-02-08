FROM oven/bun:1-alpine AS base
WORKDIR /app

# ─── Install dependencies ───
FROM base AS deps
COPY package.json bun.lockb* ./
COPY packages/types/package.json ./packages/types/
COPY packages/db/package.json ./packages/db/
COPY packages/events/package.json ./packages/events/
COPY services/inference-gateway/package.json ./services/inference-gateway/
RUN bun install --frozen-lockfile

# ─── Build ───
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages/types/node_modules ./packages/types/node_modules
COPY --from=deps /app/packages/db/node_modules ./packages/db/node_modules
COPY --from=deps /app/packages/events/node_modules ./packages/events/node_modules
COPY packages/types/ ./packages/types/
COPY packages/db/ ./packages/db/
COPY packages/events/ ./packages/events/
COPY services/inference-gateway/ ./services/inference-gateway/

# ─── Runtime ───
FROM base AS runtime
COPY --from=build /app /app
WORKDIR /app/services/inference-gateway

ENV NODE_ENV=production
ENV PORT=3001

EXPOSE 3001

CMD ["bun", "src/index.ts"]
