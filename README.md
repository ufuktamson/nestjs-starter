# Tamson NestJS Starter API

A self-hosted REST API starter: NestJS 12 on Express, strict TypeScript 6.0, Node.js 26, PostgreSQL 18 with Prisma 7, typed configuration, RFC 9457 Problem Details, structured logs, OpenAPI 3.1 and a Docker image.

<!-- @setup:start -->

> **Starter template.** Part of [Tamson Starter Kits](https://ufuktamson.github.io/tamson-starter-kits/). Run `npm run init` once to give the project its own identity and choose its modules ([docs/initialization.md](docs/initialization.md)). Phase 3 evidence: [docs/verification.md](docs/verification.md). The [NestJS Starter guide](https://ufuktamson.github.io/tamson-starter-kits/docs/nestjs.html) explains each technology and feature. To create a project in one step, run `npm create tamson-app -- my-api --starter nestjs` ([create-tamson-app](https://www.npmjs.com/package/create-tamson-app)).

<!-- @setup:end -->

## Contents

| Area        | What you get                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core        | Validated configuration, Problem Details for every error, pino JSON logs with redaction and request IDs, Helmet, CORS allowlist, rate limiting, `/v1` versioning, OpenAPI, liveness and readiness |
| Database    | PostgreSQL 18, Prisma 7.10 with the `pg` driver adapter, committed migrations, idempotent development seeds                                                                                       |
| `notes`     | Example domain: DTO validation, cursor pagination, cache-aside reads. Replace it with your own                                                                                                    |
| `users`     | Registration (can be disabled), current user, argon2id passwords <!-- @module users -->                                                                                                           |
| `auth`      | The reference auth API: sessions, refresh-token rotation with token families, reuse detection, deny-by-default access-token guard <!-- @module auth -->                                           |
| `rbac`      | Roles and permissions, admin endpoints <!-- @module rbac -->                                                                                                                                      |
| `redis`     | Shared Redis client; cache and rate-limit stores shared by every API instance <!-- @module redis -->                                                                                              |
| `queue`     | BullMQ worker with an example report job <!-- @module queue -->                                                                                                                                   |
| `telemetry` | OpenTelemetry traces over OTLP/HTTP, off without an endpoint <!-- @module telemetry -->                                                                                                           |

Module details: [docs/modules/](docs/modules/). Architecture: [docs/architecture.md](docs/architecture.md). Deployment: [docs/deployment.md](docs/deployment.md). Dependencies: [docs/dependencies.md](docs/dependencies.md). Decisions: [docs/adr/](docs/adr/README.md).

## Quick start

Requirements: Node.js 26.15 or later 26.x (`.nvmrc`), npm 11, Docker with Compose v2.

```sh
nvm install && nvm use        # Node.js from .nvmrc (or fnm use / volta)
npm ci
npm run dev                   # Docker Compose v2 required, serves API docs at /docs
```

After generation, just run `npm run dev`. It prepares missing local settings, waits for PostgreSQL, applies migrations and runs the API with reload. Open the printed URL (usually <http://127.0.0.1:4000/docs>) and try `GET /health/ready` and `POST /v1/notes`. Run `docker compose stop` when finished. For a custom database, manage services and migrations yourself and use `npm run start:dev`.

`npm run setup` never overwrites `.env`. It generates a random database password and moves the API to port 4000, so it runs beside a Next.js app on 3000. When a port is taken (another PostgreSQL on 5432, for example), it picks the next free one and says so. A project created with `npm run init` or `create-tamson-app` already has its `.env`.

It also generates `JWT_ACCESS_SECRET`, which the API and Docker Compose require. <!-- @module auth -->

<!-- @module auth:start -->

If setup selects a different API port, use the URL it reports when configuring your clients.
Set `AUTH_API_URL` in Next.js `.env.local` and `EXPO_PUBLIC_API_URL` in React Native `.env`,
then restart Next.js and Metro. Before those files exist, both starters accept
`npm run setup -- --api-url http://localhost:4001` (replace 4001 with the reported port).

<!-- @module auth:end -->

<!-- @module redis:start -->

`npm run dev` starts Redis automatically with the `redis` module. `.env.example` sets `COMPOSE_PROFILES=redis`, so `docker compose up -d postgres redis` starts it.

<!-- @module redis:end -->

Seed development data with `npm run build && npm run db:seed` (refused when `NODE_ENV=production`).

The OpenAPI page (`/docs` in development) describes the endpoints included in your selection.

The report example shows how BullMQ and Redis run work outside the request. <!-- @module queue -->

Run `node scripts/demo-admin.mjs` in a second terminal to test a temporary administrator. <!-- @module rbac -->

## Commands

| Command                       | Verifies                                                                                                           | Requires             |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------- |
| `npm run validate`            | Format, lint (zero warnings), typecheck, Knip, Prisma schema, OpenAPI drift, unit and contract tests, script tests | Nothing else         |
| `npm run test:coverage`       | Unit and integration tests with coverage thresholds (80% lines and branches)                                       | Running services     |
| `npm run test:e2e`            | Build, then Supertest journeys and the built server process                                                        | Running services     |
| `npm run openapi:generate`    | Regenerates `openapi.json` after an API change                                                                     | Nothing else         |
| `npm run build` / `npm start` | Production build and server                                                                                        | Production variables |
| `docker compose up --build`   | Migrations, then the production image on http://127.0.0.1:3000                                                     | Docker, `.env`       |

Running services means `docker compose up -d` (PostgreSQL).
<!-- @module redis:start -->

With the `redis` module, Redis runs as well (`COMPOSE_PROFILES=redis`); tests use its database 15.
<!-- @module redis:end -->

Integration and end-to-end tests use a separate `<database>_test` database, created and migrated automatically and never dropped, and never an in-memory substitute.

<!-- @setup:start -->

`npm run init` initializes a project on a clean, committed tree (starter only; it removes itself).

<!-- @setup:end -->

## License

MIT, see [LICENSE](LICENSE).
