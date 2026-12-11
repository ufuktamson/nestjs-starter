# Dependency ledger

Every direct dependency, why it is here and who owns it. Versions were selected on 2026-12-11 with `npm view` (latest stable, never a prerelease) and are kept current by Renovate (`renovate.json`). `npm ls` reports no peer conflicts; nothing is installed with `--force` or `--legacy-peer-deps`.

## Runtime and platform

| Component  | Version                             | Notes                                                                                                               |
| ---------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Node.js    | 26.15.0 (`.nvmrc`), `>=26.15.0 <27` | Active LTS line; the Docker image pins `node:26.15.0-bookworm-slim` by digest                                       |
| PostgreSQL | 18.7 (Compose, pinned by digest)    | Prisma ORM 7 supports PostgreSQL 9.6 to 18. PostgreSQL 19.0 (2026-11-19) is not yet listed by Prisma, so 18 is used |

## Production dependencies

| Package                                                              | Version               | License    | Owner     | Purpose                                                                                                                        |
| -------------------------------------------------------------------- | --------------------- | ---------- | --------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `@nestjs/common`, `@nestjs/core`, `@nestjs/platform-express`         | 12.6.3                | MIT        | core      | Framework on Express 5 (ESM-only since NestJS 12)                                                                              |
| `@nestjs/config`                                                     | 12.1.1                | MIT        | core      | Configuration namespaces (`registerAs`); validation is ours (class-validator)                                                  |
| `@nestjs/swagger`                                                    | 12.1.3                | MIT        | core      | OpenAPI 3.1 document and Swagger UI                                                                                            |
| `@nestjs/terminus`                                                   | 12.2.1                | MIT        | core      | Health check responses                                                                                                         |
| `@nestjs/throttler`                                                  | 6.8.0                 | MIT        | core      | Rate limiting guard and storage interface                                                                                      |
| `nestjs-pino`, `pino`, `pino-http`                                   | 5.3.2, 10.4.0, 11.0.0 | MIT        | core      | Structured JSON logs, request logging, redaction                                                                               |
| `helmet`                                                             | 9.0.0                 | MIT        | core      | Security headers                                                                                                               |
| `class-validator`, `class-transformer`                               | 0.15.1, 0.5.1         | MIT        | core      | DTO and configuration validation; see the maintenance note below                                                               |
| `reflect-metadata`, `rxjs`                                           | 0.2.2, 7.8.2          | Apache-2.0 | core      | NestJS peer dependencies                                                                                                       |
| `@prisma/client`, `@prisma/adapter-pg`                               | 7.10.1 (exact)        | Apache-2.0 | core      | ORM client and the `pg` driver adapter; exact so that client, CLI and adapter always match                                     |
| `argon2`                                                             | 0.45.2                | MIT        | users     | argon2id password hashing (prebuilt binaries; install script not needed) <!-- @module users -->                                |
| `@nestjs/jwt`                                                        | 12.0.5                | MIT        | auth      | Signing and verifying HS256 access tokens <!-- @module auth -->                                                                |
| `ioredis`                                                            | 6.1.1                 | MIT        | redis     | Redis client <!-- @module redis -->                                                                                            |
| `@nestjs/bullmq`, `bullmq`                                           | 12.0.2, 6.7.13        | MIT        | queue     | Job queue and worker <!-- @module queue -->                                                                                    |
| `@opentelemetry/api`                                                 | 1.10.0                | Apache-2.0 | telemetry | Tracing API <!-- @module telemetry -->                                                                                         |
| `@opentelemetry/sdk-node`, `@opentelemetry/exporter-trace-otlp-http` | 0.302.0               | Apache-2.0 | telemetry | Node SDK and OTLP/HTTP exporter <!-- @module telemetry -->                                                                     |
| `@opentelemetry/auto-instrumentations-node`                          | 0.84.1                | Apache-2.0 | telemetry | HTTP, Express, `pg` and other client instrumentation (fs, dns and net disabled) <!-- @module telemetry -->                     |
| `@prisma/instrumentation`                                            | 7.10.1 (exact)        | Apache-2.0 | telemetry | Prisma query spans <!-- @module telemetry -->                                                                                  |
| `import-in-the-middle`                                               | 3.7.1                 | Apache-2.0 | telemetry | Synchronous ESM loader hooks (`module.registerHooks`); `module.register()` is deprecated in Node 26 <!-- @module telemetry --> |

## Development dependencies

| Package                                                                          | Version                                  | License         | Purpose                                                                                                  |
| -------------------------------------------------------------------------------- | ---------------------------------------- | --------------- | -------------------------------------------------------------------------------------------------------- |
| `typescript`                                                                     | 6.0.3                                    | Apache-2.0      | Type checking (`noEmit`); Renovate holds `<6.1.0` until reviewed                                         |
| `@nestjs/cli`, `@swc/core`, `@swc/cli`                                           | 12.0.15, 1.16.30, 0.8.2                  | MIT, Apache-2.0 | Build with SWC (`nest build`), seeds compiled with the SWC CLI                                           |
| `prisma`                                                                         | 7.10.1 (exact)                           | Apache-2.0      | CLI: generate, migrate, validate, seed                                                                   |
| `vitest`, `@vitest/coverage-v8`, `unplugin-swc`                                  | 5.1.2, 5.1.2, 2.0.0                      | MIT             | Test runner with decorator metadata through SWC ([ADR-0001](adr/0001-vitest-with-swc-for-esm-nestjs.md)) |
| `@nestjs/testing`, `supertest`, `@types/supertest`                               | 12.6.3, 7.3.2, 7.2.1                     | MIT             | Application testing module and HTTP assertions                                                           |
| `eslint`, `@eslint/js`, `typescript-eslint`, `eslint-config-prettier`, `globals` | 10.16.0, 10.0.1, 8.75.0, 10.2.0, 17.15.0 | MIT             | Lint (`strictTypeChecked`), project boundary rule                                                        |
| `prettier`                                                                       | 3.10.2                                   | MIT             | Formatting                                                                                               |
| `knip`                                                                           | 6.55.0                                   | ISC             | Unused files, exports and dependencies                                                                   |
| `pino-pretty`                                                                    | 13.2.0                                   | MIT             | Readable logs in development only (`LOG_FORMAT=pretty`, refused in production)                           |
| `@types/node`, `@types/express`                                                  | 26.6.12, 5.0.6                           | MIT             | Types                                                                                                    |

## Install scripts

npm 11 runs no dependency install script unless `package.json` `allowScripts` allows it. Every package that declares one is listed there as `false`, after checking that the project works without it:

| Package                     | Script                                      | Why it is not needed                                                                                                                                 |
| --------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prisma`, `@prisma/engines` | Engine download                             | The runtime uses the driver adapter and no Rust engine; the CLI fetches its schema engine on first use (the `migrate` image does this at build time) |
| `@swc/core`                 | Binary check                                | The platform binary is an optional dependency                                                                                                        |
| `argon2`                    | Build from source fallback                  | Prebuilt binaries ship in the package (linux x64/arm64 glibc and musl, darwin, windows) <!-- @module users -->                                       |
| `@scarf/scarf`              | Download analytics (from `swagger-ui-dist`) | Telemetry to a third party; never wanted                                                                                                             |
| `msgpackr-extract`          | Native build                                | `msgpackr` falls back to JavaScript <!-- @module queue -->                                                                                           |
| `protobufjs`                | Version check                               | Not needed at run time <!-- @module telemetry -->                                                                                                    |
| `fsevents`                  | Native build (macOS)                        | Optional file watching                                                                                                                               |

## Maintenance notes

- **`class-transformer` 0.5.1** was last published in December 2022. It is the transformation library that NestJS's `ValidationPipe` integrates with, and it has no known advisory at selection time. Exception recorded; replace it if NestJS adopts an alternative.
- **Prisma 8** is in release candidates (`latest` points to `8.0.0-rc.*`). Prisma 7 is the selected stable line; Renovate holds `prisma` and `@prisma/*` below 8 until 8.0 is final and reviewed.
- **`effect` override (GHSA-7589-6fvf-x4pw, high, ReDoS in `Schema.TemplateLiteral`):** `@prisma/config` 7.10.1, the newest stable Prisma, pins `effect` to exactly 3.20.0. `package.json` `overrides` raises it to 3.22.6, the patched release on the same major line, for `@prisma/config` only. The Prisma CLI (`validate`, `generate`, `migrate deploy`, `migrate diff`, `migrate status`) and the Docker `migrate` image were verified with it on 2026-12-11. Remove the override when a stable Prisma release depends on `effect` 3.22.1 or later.
- **`gaxios` override (`glob` GHSA-3g3m-2fjr-6pw4 and GHSA-c6wh-w8c3-cv3g, `minimatch` GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4, moderate, production dependencies):** `@opentelemetry/auto-instrumentations-node` → `@opentelemetry/resource-detector-gcp` → `gcp-metadata` 8.1.4 pins `gaxios` 7.1.3, which declared an unused `rimraf` 5 → `glob` 10 → `minimatch` 9 chain. `package.json` `overrides` raises it to 7.1.4, the next patch release, which drops `rimraf`, for `gcp-metadata` only. The chain left the tree and `npm audit --omit=dev` reports 0. Verified 2026-12-11: the auto-instrumentations and resource detectors load, and `gcp-metadata` reaches a local metadata server through `gaxios` 7.1.4. npm ignores the override in projects initialized without telemetry. Remove it when the GCP resource detector moves to `gcp-metadata` 9 (`gaxios` 8). <!-- @module telemetry -->
- **`minimatch` override for `@nestjs/cli` (GHSA-3924-r96c-gp9w, low, development tool):** the newest `@nestjs/cli` (12.0.15) pins `minimatch` 11.0.9. The override raises exactly that version to 11.0.12 on the same major line; it is version-qualified so that `@swc/cli`, a peer of the Nest CLI, keeps its own in-range `minimatch` 9. `nest build` compiled the project on 2026-12-11. Remove it when `@nestjs/cli` depends on `minimatch` 11.0.10 or later.
- **Moderate advisories in a development tool (accepted):** the newest `@swc/cli` (0.8.2) depends on `minimatch` ^9.0.3, so `minimatch` 9.0.9 remains within GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4. Both are fixed only in `minimatch` 11, a rewritten matcher, and forcing a major version is against the dependency policy. `@swc/cli` calls `minimatch` only for its `--only` and `--ignore` options, which this project does not use (`.swcrc` `exclude` is handled by `@swc/core`), and it is not in the image. Resolved when `@swc/cli` moves to `minimatch` 11.
- **Optional packages and the image:** `@prisma/client` declares `prisma` and `typescript` as optional peers, which npm marks `devOptional` and keeps with `--omit=dev` alone. The runtime image therefore installs with `--omit=dev --omit=optional`; only the `migrate` image carries the Prisma CLI. The runtime optional packages this also omits are not needed: `msgpackr-extract` (native acceleration for BullMQ's `msgpackr`, which falls back to JavaScript) and `pg-cloudflare` (Cloudflare Workers only). Measured 2026-12-11: runtime image 1,047.7 → 713.0 MB, `migrate` image 1,619.8 → 1,120.0 MB (uncompressed); [deployment.md](deployment.md#image).
- **Two `import-in-the-middle` copies:** `@prisma/instrumentation` 7.10 depends on `@opentelemetry/instrumentation` 0.207 with `import-in-the-middle` 2.x. Prisma spans come from Prisma's own tracing hook, not from module patching, and the telemetry end-to-end test receives them. <!-- @module telemetry -->

<!-- @module redis:start -->

## Services

- **Redis 8.8.6** (Compose image pinned by digest) runs as a separate process and is not linked into the application. Redis 8 is offered under RSALv2, SSPLv1 or AGPLv3 (the project's choice); this starter only talks to it over the network. This is not legal advice: review those terms for how you host or distribute it. Valkey is a BSD-licensed, protocol-compatible alternative; `ioredis` and BullMQ work with either.

<!-- @module redis:end -->
