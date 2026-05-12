FROM oven/bun:1-slim

WORKDIR /app/frameworks/spark

# Spark is self-contained; its runtime imports only local modules and Bun
# built-ins, so the image does not need the monorepo workspaces.
COPY frameworks/spark/package.json ./
COPY frameworks/spark/src ./src

CMD ["bun", "run", "src/index.ts"]
