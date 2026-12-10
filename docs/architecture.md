# Architecture

A modular monolith: one deployable NestJS application whose features are modules with explicit boundaries. Decisions: [ADRs](adr/README.md); ecosystem rationale lives in engineering-standards (blueprint `docs/architecture/nestjs-starter.md`).

## Layers

```text
src/main.ts, src/instrument.ts, src/app.module.ts, src/openapi.ts   composition root
        │
        ├── src/modules/*        features that own tables (notes; optional users, auth, rbac)
        ├── src/integrations/*   infrastructure adapters (optional redis, queue, telemetry)
        ▼
src/core/                        config, database, logging, http, security, health, openapi, cache, time
```

- Core never imports a module or an integration. Modules never import integrations. Others import a module or integration only through its `index.ts`. `scripts/lint-boundaries.mjs` enforces this as the ESLint rule `project/module-boundaries`.
- The composition root is the only place that knows which optional modules exist; removing a module means removing its registration there and its own files.

<!-- @setup:start -->

- In the starter, those registrations are tagged `@module <name>` so that `npm run init` can remove a module completely.

<!-- @setup:end -->

### Extension points in core

| Extension point                       | Core default                                  |
| ------------------------------------- | --------------------------------------------- |
| `request.principal`, `@Public()`      | No principal; every route is open             |
| `RolesResolver`                       | None: principals have no roles                |
| `CacheStore`                          | `MemoryCacheStore`: per process, bounded, TTL |
| Rate-limit store (`ThrottlerStorage`) | In memory, per process                        |
| `ReadinessRegistry`                   | The `database` check                          |
| OpenAPI `DocumentTransform`s          | None                                          |

Filled by optional modules:

- `auth`: a global access-token guard (deny by default) sets the principal; an OpenAPI transform adds `bearerAuth` and a `401` to protected operations. <!-- @module auth -->
- `rbac`: `RolesService` is the `RolesResolver`; a permissions guard runs after authentication. <!-- @module rbac -->
- `redis`: shared cache and rate-limit stores (an atomic Lua script) and a `redis` readiness check. <!-- @module redis -->

## Request pipeline

1. Request ID middleware: reuses a well-formed `X-Request-Id` (8–128 characters of `[A-Za-z0-9._:-]`) or generates a UUID, and echoes it. It runs first, so even body-parser errors carry it.
2. `trust proxy` (explicit: `false`, a hop count or proxy addresses; never `true`), JSON body parser with a limit (`BODY_LIMIT`, default `100kb`), Helmet, CORS for exact allowlisted origins only and without credentials.
3. URI versioning: `/v1/...`; health endpoints are version neutral.
4. Guards, in registration order: the rate limiter (`429 RATE_LIMITED` with `Retry-After`), then module guards (access token, permissions).
5. The global validation pipe: whitelist, unknown properties rejected, transformation; failures are `422 VALIDATION_ERROR` with `errors: [{ field, code, message }]`.
6. The global Problem Details filter turns every error into `application/problem+json` with `type`, `title`, `status`, `code`, `instance`, `requestId` and, outside production 5xx, `detail`. Production 5xx bodies carry only `type`, `title`, `status`, `code: "INTERNAL_ERROR"` and `requestId`.

Problem `type` is `about:blank` unless a base URL is configured (`PROBLEM_TYPE_BASE_URL`, or the value `npm run init` writes to `src/core/openapi/api-info.ts`); then it is `<base>/<code-in-kebab-case>`.

## Configuration

Each owner validates its own variables with class-validator when the application starts: core in `src/core/config/core.config.ts`, every module and integration in its `config.ts`. All problems are reported at once, and the process exits non-zero with one JSON line (`startup failed`). Production refuses development conveniences: `LOG_FORMAT=pretty`, Swagger UI unless `SWAGGER_ENABLED=true`, and generated secrets. `.env.example` documents every variable.

## Data

- PostgreSQL 18 through Prisma ORM 7.10 with the `@prisma/adapter-pg` driver adapter (no Rust query engine at run time). The client is generated into `src/generated/prisma` (ignored by Git; `postinstall` and `build` regenerate it).
- The schema is split by owner in `prisma/schema/`: `core.prisma` (generator and datasource) and one file per module. A module's tables are queried only by that module's services.
- Migrations are committed in `prisma/migrations/` and applied with `prisma migrate deploy` (the Compose `migrate` service runs it before the API starts). Removing a module during `npm run init` replaces the history with one baseline migration generated from the remaining schema.
- Seeds are per owner in `prisma/seed/`, idempotent (upserts with fixed IDs), registered in `prisma/seed/index.ts` and refused when `NODE_ENV=production`.
- Identifiers are UUIDv7, so ordering by ID is ordering by creation time (cursor pagination).

## Security

See [SECURITY.md](../SECURITY.md) for the summary.

<!-- @module auth:start -->

### Sessions (`auth`)

The module implements the reference auth API of the Tamson Starter Kits exactly; `contracts/reference-auth-api.json` is the vendored contract and `src/modules/auth/contract.spec.ts` checks the generated `openapi.json` against it.

- **Access tokens:** HS256 JWTs with only `sub`, `roles`, `iat`, `exp`, `iss`, `aud` and `jti`, at most 15 minutes (`ACCESS_TOKEN_TTL_SECONDS`). Verification pins the algorithm, issuer and audience. The global guard answers `401 ACCESS_TOKEN_INVALID` before any handler runs.
- **Refresh tokens:** 32 random bytes (base64url), stored only as a SHA-256 hash, in a token family (one per sign-in) with an absolute lifetime (`REFRESH_TOKEN_TTL_SECONDS`, 30 days) and an idle lifetime per token (`REFRESH_TOKEN_IDLE_SECONDS`, 7 days).
- **Rotation:** one READ COMMITTED transaction claims the token with a single conditional `UPDATE ... SET rotated_at = now WHERE token_hash = $1 AND rotated_at IS NULL AND expires_at > now`. PostgreSQL row locking makes concurrent claims of the same token wait for the winner's commit and then match nothing, so exactly one request succeeds. The winner stores the successor in the same transaction; a revoked or expired family rolls the claim back.
- **Losers:** a token rotated less than `REFRESH_REUSE_GRACE_SECONDS` (10) ago answers `401 REFRESH_TOKEN_SUPERSEDED` and changes nothing. Later presentations answer `401 REFRESH_TOKEN_REUSED` and revoke the whole family. Unknown, expired or revoked tokens answer `401 REFRESH_TOKEN_INVALID`.
- **Revocation:** sign-out revokes the family (idempotent `204`), password change revokes every family of the user, deactivation (`rbac`) revokes every family, and a refresh for a deactivated account revokes that family. Access tokens already issued stay valid until they expire: there is no denylist (accepted trade-off, at most 15 minutes).
- **Lost responses:** if a client loses the winning refresh response, its next attempt gets `SUPERSEDED` or `REUSED` and the user signs in again; this is the accepted safe failure.

<!-- @module auth:end -->

## Operations

- **Logs:** pino JSON lines on stdout with `req.id`, method, URL, status, duration and `userId` when known. Request and response bodies are never logged; credentials, cookies and token fields are redacted centrally. Before the logger exists, Nest's own messages are JSON lines too.
- **Health:** `GET /health/live` (process alive) and `GET /health/ready` (every registered dependency answers within 3 seconds; otherwise `503 NOT_READY` naming the failing dependency outside production).
- **Shutdown:** `SIGTERM` closes the HTTP server, workers and connections. Shutdown is bounded: after 10 seconds the process exits with code 1, before Compose's 15-second kill.

<!-- @module redis:start -->

- **Redis outage:** readiness fails, the cache falls back to the database, and rate-limited routes fail closed with `503` because limits can no longer be enforced across instances. The client reconnects on its own; the outage and the recovery are each logged once.

<!-- @module redis:end -->
<!-- @module telemetry:start -->

- **Traces:** with `OTEL_EXPORTER_OTLP_ENDPOINT` set, `src/instrument.ts` (preloaded with `--import`) starts the OpenTelemetry Node SDK with HTTP, Express, `pg`, ioredis and Prisma instrumentation and an OTLP/HTTP exporter. Without an endpoint nothing is loaded.

<!-- @module telemetry:end -->

## Testing

| Layer       | Files                    | Runs against                                                                    |
| ----------- | ------------------------ | ------------------------------------------------------------------------------- |
| Unit        | `src/**/*.spec.ts`       | Pure logic, configuration, guards, the OpenAPI contract check                   |
| Integration | `src/**/*.int-spec.ts`   | The real application module with real services (PostgreSQL, Redis when present) |
| End-to-end  | `test/e2e/*.e2e-spec.ts` | Supertest journeys and the built server process (`dist/`)                       |

Integration and end-to-end tests share the `<database>_test` database: Vitest's global setup applies the migrations (`prisma migrate deploy`; nothing is dropped), files run one at a time, and each test empties the tables it uses. Each test acts as its own client address (`X-Forwarded-For` with `TRUST_PROXY=1`), so per-client rate limits do not leak between tests. Coverage (unit plus integration) must reach 80% of lines and branches in `src/core`, `src/modules` and `src/integrations`.
