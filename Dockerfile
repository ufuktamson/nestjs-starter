# syntax=docker/dockerfile:1
# Multi-stage image for the API (docs/deployment.md). No secrets are used at build time:
# configuration is read and validated when the container starts.
#   default target  runtime: the API, production dependencies only, non-root
#   --target migrate        applies committed migrations (`prisma migrate deploy`), then exits

ARG NODE_IMAGE=node:26.15.0-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
# Install scripts stay off (package.json allowScripts); the Prisma client is generated below.
RUN npm ci --ignore-scripts --no-audit --no-fund

FROM deps AS build
COPY . .
RUN npm run build

# Production dependencies with the Prisma CLI. npm marks @prisma/client's optional peers (the CLI,
# TypeScript and their trees) devOptional, so `--omit=dev` alone keeps them.
FROM ${NODE_IMAGE} AS migrate-deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

# The API's dependencies only. `--omit=optional` also drops the devOptional CLI tree; the runtime
# optional packages it removes have fallbacks (docs/dependencies.md).
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund

FROM ${NODE_IMAGE} AS migrate
WORKDIR /app
# The schema engine needs OpenSSL. Install scripts are off, so the engine binary is fetched here,
# at build time, instead of at run time into a read-only file system.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
COPY --from=migrate-deps /app/node_modules ./node_modules
COPY package.json prisma.config.ts ./
COPY prisma/schema ./prisma/schema
COPY prisma/migrations ./prisma/migrations
RUN node_modules/.bin/prisma version
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
# The API never runs npm or corepack; removing them shrinks the image and its attack surface.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/health/live').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "--import", "./dist/src/instrument.js", "dist/src/main.js"]
