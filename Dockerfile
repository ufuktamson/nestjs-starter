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

FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
# npm keeps @prisma/client's optional peers (the Prisma CLI, TypeScript) here; docs/deployment.md.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM deps AS migrate
# The schema engine needs OpenSSL. Install scripts are off, so the engine binary is fetched here,
# at build time, instead of at run time into a read-only file system.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*
COPY prisma.config.ts ./
COPY prisma/schema ./prisma/schema
COPY prisma/migrations ./prisma/migrations
RUN node_modules/.bin/prisma version
USER node
CMD ["node_modules/.bin/prisma", "migrate", "deploy"]

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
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
