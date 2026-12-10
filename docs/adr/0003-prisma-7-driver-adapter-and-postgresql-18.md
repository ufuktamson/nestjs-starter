# ADR-0003: Prisma 7 with the `pg` driver adapter on PostgreSQL 18

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

Prisma is the approved ORM. On 2026-12-11 the npm `latest` tag of `prisma` pointed to `8.0.0-rc.42`; the Prisma release-status page states that 8.0 is not final and that Prisma 7 receives fixes for 18 months after 8.0. Prisma ORM 7 lists PostgreSQL 9.6 to 18 as supported; PostgreSQL 19.0 was released on 2026-11-19.

## Decision

- `prisma`, `@prisma/client`, `@prisma/adapter-pg` and `@prisma/instrumentation` at exactly 7.10.1, held below 8 by Renovate.
- The `prisma-client` generator (ESM, output `src/generated/prisma`) with the `pg` driver adapter: no Rust query engine at run time and no engine download in the runtime image.
- PostgreSQL 18.7 in Compose and CI.
- A multi-file schema with one file per owning module, so that module removal removes its models.

## Consequences

- Install scripts stay disabled; the CLI fetches its schema engine on first use (the `migrate` image does it at build time).
- Move to PostgreSQL 19 when Prisma lists it as supported; move to Prisma 8 after 8.0 is final and the change is reviewed.
