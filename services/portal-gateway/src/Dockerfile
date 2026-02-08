# ─── Portal Gateway Dockerfile ───
# Multi-stage build for the portal-gateway service

FROM oven/bun:1 AS base
WORKDIR /app

# ─── Install Dependencies ───
FROM base AS deps
COPY package.json bun.lockb* ./
COPY packages/types/package.json ./packages/types/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/events/package.json ./packages/events/package.json
COPY services/portal-gateway/package.json ./services/portal-gateway/package.json
RUN bun install --frozen-lockfile

# ─── Build ───
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY packages/ ./packages/
COPY services/portal-gateway/ ./services/portal-gateway/
COPY tsconfig.json ./
WORKDIR /app/services/portal-gateway
RUN bun build src/index.ts --outdir dist --target bun

# ─── Runtime ───
FROM base AS runtime
WORKDIR /app

COPY --from=build /app/services/portal-gateway/dist ./dist
COPY --from=deps /app/node_modules ./node_modules

ENV NODE_ENV=production
ENV PORT=3002

EXPOSE 3002

CMD ["bun", "dist/index.js"]
