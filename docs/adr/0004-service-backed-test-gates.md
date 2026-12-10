# ADR-0004: Integration tests against real services, outside `validate`

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

The standards ask for `npm run validate` to run every gate and to need nothing else. The behaviors that matter most here (atomic refresh rotation, unique constraints under concurrency, advisory locks, Redis Lua scripts, job processing) cannot be tested truthfully with mocked repositories or in-memory substitutes.

## Decision

- `npm run validate` runs every gate that needs no service: format, lint, typecheck, Knip, Prisma schema validation, OpenAPI drift and contract checks, unit tests and script tests.
- `npm run test:coverage` (unit plus integration, 80% lines and branches) and `npm run test:e2e` need PostgreSQL, and Redis while the `redis` module is present. They use the `<database>_test` database: Vitest's global setup applies migrations with `prisma migrate deploy` and never drops anything; tests empty the tables they use.
- CI provides service containers; locally, Docker Compose.

## Consequences

- Definition of Done for database, API or security changes includes `test:coverage` and `test:e2e`, not only `validate`.
- A test database that drifted from the migrations (for example after editing a migration by hand) is reported by `prisma migrate deploy`; recreate it deliberately.
