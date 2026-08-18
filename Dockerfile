# syntax=docker/dockerfile:1

# =============================================================================
# spendwise-ai — TypeScript full-stack app (React SPA + Express/tRPC + MySQL)
#
#   Build:  docker build -t spendwise-ai .
#   Run:    docker run --env-file .env -p 3000:3000 spendwise-ai
#
# The scaffold platform hooks in vite.config.ts are gated behind
# USE_MANUS_PLATFORM; the image defaults to a vanilla build so it runs
# anywhere. Pass --build-arg USE_MANUS_PLATFORM=true for scaffold builds.
# =============================================================================

FROM node:22-alpine AS builder

# pnpm version is pinned here AND in package.json ("packageManager");
# keep the two in sync.
RUN corepack enable && corepack prepare pnpm@10.4.1 --activate

WORKDIR /app

# Install dependencies first so the layer cache survives source-only changes.
# patches/ is required by pnpm.patchedDependencies (wouter).
COPY package.json pnpm-lock.yaml ./
COPY patches ./patches
RUN pnpm install --frozen-lockfile

COPY . .

ARG USE_MANUS_PLATFORM=false
ENV USE_MANUS_PLATFORM=$USE_MANUS_PLATFORM

# Client bundle (Vite -> dist/public) + server bundle (esbuild -> dist/index.js)
RUN pnpm run build

# -----------------------------------------------------------------------------
FROM node:22-alpine AS runner

ENV NODE_ENV=production
WORKDIR /app

# The server bundle marks all packages external (--packages=external),
# so the runtime needs the production node_modules alongside dist/.
COPY --from=builder /app/package.json /app/pnpm-lock.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist

# Drop root: the bundle is plain node, so a dedicated user is sufficient.
USER node

EXPOSE 3000

# The app serves the SPA at / (no dedicated health route yet).
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -q -O /dev/null http://localhost:3000/ || exit 1

CMD ["node", "dist/index.js"]
