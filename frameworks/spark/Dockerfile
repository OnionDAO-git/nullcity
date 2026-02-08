FROM oven/bun:1-slim

WORKDIR /app

# Copy workspace root files for dependency resolution
COPY package.json bun.lockb ./
COPY frameworks/spark/package.json ./frameworks/spark/
COPY sdk/typescript/package.json ./sdk/typescript/
COPY packages/types/package.json ./packages/types/

# Install dependencies
RUN bun install --production --frozen-lockfile

# Copy source
COPY packages/types/ ./packages/types/
COPY sdk/typescript/ ./sdk/typescript/
COPY frameworks/spark/ ./frameworks/spark/

WORKDIR /app/frameworks/spark

CMD ["bun", "run", "src/index.ts"]
