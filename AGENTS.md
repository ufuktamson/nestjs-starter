# AGENTS.md — NestJS API

Primary contract for AI agents and humans in this repository. `CLAUDE.md` imports it.

- **Purpose:** a self-hosted REST API on NestJS 12 (Express), TypeScript 6.0, Node.js 26, PostgreSQL 18 and Prisma 7, with typed configuration, Problem Details, structured logs, OpenAPI 3.1 and a Docker image. Based on Tamson Starter Kits' `nestjs-starter`.
- **Follows:** engineering-standards `2026-12-baseline` (rationale only; not needed to build or run).
- **Architecture:** [docs/architecture.md](docs/architecture.md). **Decisions:** [docs/adr/](docs/adr/README.md). **Deployment:** [docs/deployment.md](docs/deployment.md).

## Read first

`AGENTS.md` → `README.md` → `docs/architecture.md` → `package.json` scripts → the module you change and its tests. Never scan `node_modules/`, `dist/`, `coverage/` or `src/generated/` (the generated Prisma client).

## Commands

| Command                              | Verifies                                                                                         | Requires                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ | ---------------------------------------- |
| `npm ci`                             | Clean install from the lockfile (install scripts stay off; `postinstall` generates the client)   | Node 26.15+ (`.nvmrc`), npm 11           |
| `npm run validate`                   | Format, lint (zero warnings), typecheck, Knip, Prisma schema, OpenAPI drift, unit tests, scripts | Nothing else                             |
| `npm run test:coverage`              | Unit and integration tests against real PostgreSQL (and Redis), 80% lines and branches           | `docker compose up -d`                   |
| `npm run test:e2e`                   | Build, Supertest journeys, the built server process                                              | `docker compose up -d`                   |
| `npm run setup`                      | Creates `.env` (generated local secrets, free ports) if missing, then checks the setup           | Nothing else                             |
| `npm run start:dev`                  | Development server on http://127.0.0.1:4000 with the `.env` from setup (`/docs` for Swagger UI)  | `.env`, PostgreSQL, `npm run db:migrate` |
| `npm run openapi:generate`           | Regenerates `openapi.json`; commit it with every API change                                      | Nothing else                             |
| `npm run db:migrate:dev -- --name x` | Creates a migration from a schema change                                                         | PostgreSQL                               |
| `docker compose up --build`          | Migrations, then the production image                                                            | Docker, `.env`                           |

<!-- @setup:start -->

Starter only (removed by `npm run init`): `npm run init` initializes a project on a clean, committed tree. Lines tagged `@module <name>`, `@module <name>:start`/`:end` blocks and `@setup` blocks are processed by initialization. Register optional modules on such lines.

<!-- @setup:end -->

## Architecture rules

- `src/app.module.ts`, `src/main.ts`, `src/instrument.ts` and `src/openapi.ts` (composition root) → `src/modules/*` and `src/integrations/*` → `src/core`. Core never imports modules or integrations; modules never import integrations; a module or integration is imported by others only through its `index.ts`. The ESLint `project/module-boundaries` rule enforces this.
- Core defines extension points that optional code fills: `Principal` and `@Public()`, `RolesResolver`, `CacheStore`, the rate-limit store, `ReadinessRegistry` and OpenAPI `DocumentTransform`s. Never make core import an optional module.
- Each module owns its tables: its Prisma file in `prisma/schema/`, its seed in `prisma/seed/`, and the only code that queries them. Other modules call its service.
- `process.env` is read only in `src/core/config/` and the modules' and integrations' `config.ts` (plus the seed entry and `prisma.config.ts`), validated with class-validator. Production refuses development defaults.
- Errors cross boundaries as `AppException` with a stable `code`; every HTTP error is Problem Details. Log through Nest's `Logger` (pino underneath); never log request bodies, tokens, passwords or secrets.
- Every endpoint has an `operationId` (the handler name), a summary and documented responses, including Problem Details codes (`@ApiProblem`). `openapi.json` is committed and checked for drift.
- Optional modules (recorded in `.starter-kit.json` in generated projects) stay self-contained: code, Prisma schema, seed, packages, environment variables, Compose services, docs and tests.

## Tests

Cover the success and main failure paths; bug fixes get a failing-first test. Database behavior is tested against real PostgreSQL (`*.int-spec.ts`), never mocked repositories; concurrency-sensitive code gets a parallel test. Unit tests (`*.spec.ts`) cover pure logic; end-to-end tests (`test/e2e/`) use the public HTTP API and the built server. No snapshot-only tests, no assertions on mocks you configured yourself, no committed `.only`, no `.skip` without an issue link. Coverage thresholds (80% lines and branches) are not lowered. Report the commands you ran and their real results.

## Dependencies

Prefer the platform, NestJS and existing packages. Never `--force` or `--legacy-peer-deps`; stable releases only (Prisma stays on 7.x until 8.0 is final and reviewed). Record each direct dependency in `docs/dependencies.md`. Packages with install scripts must be reviewed and listed in `package.json` `allowScripts`.

## Boundaries

- Never read or print `.env*` files (except `.env.example`), keys, certificates or tokens. Never commit secrets.
- Never run destructive database commands (`prisma migrate reset`, `DROP`) against a database you did not create for the task; tests only use `<database>_test`.
- Local checkpoint commits only when the task asks for them. Never push, tag, publish, create remotes, install global tools or run destructive Git commands.
- Stop and ask before: changing an accepted ADR or the reference auth API; adding a runtime dependency or credentialed service; touching authentication, session handling, cryptography, CORS or security headers; weakening any test, lint rule, type check or threshold; retrying a gate that failed twice.

## Definition of Done

`npm run validate` passes; for database, API or security changes, `npm run test:coverage` and `npm run test:e2e` pass too; a schema change comes with a migration; tests, docs (`docs/architecture.md`, `docs/dependencies.md`, module docs, `.env.example`, ADRs) and `openapi.json` are updated in the same change; the commit message is a Conventional Commit; evidence is reported.
