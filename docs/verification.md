# Phase 3 verification record

Evidence for the Phase 3 acceptance checks (engineering-standards
`docs/phases/phase-3-nestjs-starter.md`). Template-only: initialization removes this file.

- Date: 2026-12-11. Machine: Apple M5 (arm64), macOS (Darwin 27.0.0).
- Tools: Node.js 26.15.0, npm 11.21.3, Docker 29.8.2 with Compose 5.5.1. Gitleaks 8.30.1 and actionlint 1.7.12 ran as Docker images; the Renovate 45.28.0 validator ran through `npx`.
- Services: PostgreSQL 18.7 and Redis 8.8.6 (the Compose images, pinned by digest).
- Key packages: `@nestjs/*` 12.6.3, Prisma 7.10.1, TypeScript 6.0.3, Vitest 5.1.2 with `unplugin-swc` 2.0.0, ESLint 10.16.0, Knip 6.55.0.

**PASS** = run on this machine and passed. **NOT RUN** = not executed; no result is claimed.

The full-profile results come from the starter at `caee990`:

- `npm ci`, `npm run validate`, `npm run test:coverage`, `npm run test:e2e`, the Docker Compose journey, audits and Gitleaks.

The fresh-initialization results:

- The minimal profile was initialized from `caee990`.
- The full profile was initialized from `eb45e86` and had the same results. Later commits changed the queue report controller, which the starter run covers, and added the `effect` override, which the minimal run covers.

## Summary

| Milestone | Check                                                                                                                                        | Result  |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 3.1       | Prisma 7.10.1 is the newest stable release; Jest without flags fails on ESM-only Nest packages, so Vitest is selected (spike in the spec)    | PASS    |
| 3.2       | `npm ci` without `--force`, `--legacy-peer-deps` or peer warnings; `npm run validate` (format, lint, typecheck, Knip, Prisma, OpenAPI drift) | PASS    |
| 3.2       | Module boundaries enforced by the ESLint rule `project/module-boundaries` (script tests cover allowed and denied imports)                    | PASS    |
| 3.3       | Configuration, logging, Problem Details, security headers, CORS, throttling, versioning, health and shutdown tests (list below)              | PASS    |
| 3.3       | Invalid configuration: the built server exits non-zero with one JSON fatal line naming every problem                                         | PASS    |
| 3.4       | `prisma migrate deploy` and `prisma db seed` against PostgreSQL 18.7; seeding twice changes nothing (both profiles)                          | PASS    |
| 3.5       | 10 concurrent registrations of one email: one `201`, nine `409 EMAIL_TAKEN` (real PostgreSQL)                                                | PASS    |
| 3.6       | Real PostgreSQL rotation, grace, reuse, revocation, isolation and password-change tests; reference contract compatibility test               | PASS    |
| 3.7       | Deny by default, `403 FORBIDDEN`, role assignment reaching tokens, concurrent role replacement, deactivation                                 | PASS    |
| 3.8       | Cache and rate limits shared by two app instances through real Redis; BullMQ report completes; spans reach a local OTLP receiver             | PASS    |
| 3.9       | Fresh minimal initialization with a non-default identity and every optional module removed: validate, migrate, seed, tests, build, Compose   | PASS    |
| 3.9       | Fresh full initialization with a non-default identity: validate, migrate, seed, tests, build, Compose journey                                | PASS    |
| 3.10      | Coverage thresholds (80% lines and branches) in both profiles                                                                                | PASS    |
| 3.11      | `docker compose up --build --wait`: `migrate` exits 0, `api` healthy; journeys pass against it; non-root, read-only root filesystem          | PASS    |
| 3.12      | actionlint, `renovate-config-validator --strict`, Gitleaks (history), `npm audit --omit=dev --audit-level=high`, `npm audit signatures`      | PASS    |
| 3.12      | Hosted GitHub Actions run                                                                                                                    | NOT RUN |

## Full profile

### Static checks and unit tests

- **`npm ci`:** exit 0, with no peer warnings and no forced flags.
- **`npm run validate`:** exit 0.
  - It runs Prettier, ESLint with zero warnings, `tsc --noEmit`, Knip, `prisma validate` and the `openapi.json` drift check.
  - Unit tests: 35 passed. Script tests: 25 passed.

### Integration and end-to-end tests

- **`npm run test:coverage`** (unit and integration, real PostgreSQL and Redis): 17 files, 89 tests passed.
  - Statements 93.58%, branches 87.22%, functions 96.8%, lines 94.45%.
- **`npm run test:e2e`** (build, then 4 files): 5 tests passed.
  - `runs in production with JSON logs, request IDs and a graceful SIGTERM`
  - `exits non-zero with a readable message on invalid configuration`
  - `exports HTTP, Express and database spans to the OTLP endpoint`
  - `checks health, reads the API description and manages notes`
  - `registers, signs in, refreshes, works and signs out`

### Behaviors covered by integration tests

Each behavior has a test against the real services:

- **Core platform (3.3):**
  - Liveness and readiness, including the database being down.
  - Request IDs, which are reused when well-formed and replaced otherwise.
  - Problem Details for unknown routes, bad JSON and large bodies; the configured problem type base URL.
  - Security headers, CORS for configured origins only, and the OpenAPI document outside production only.
  - Global `429` with `Retry-After`, except for health checks.
  - Startup refusal with invalid configuration.
- **Users (3.5):**
  - Normalized email and an argon2id hash.
  - Concurrent registrations.
  - Password policy.
  - Registration disabled answers `404`.
- **Auth (3.6):**
  - Only a SHA-256 hash of the refresh token is stored.
  - **Exactly one of 25 parallel refreshes of one token succeeds.**
  - Parallel refreshes across several families of one user are serialized.
  - `SUPERSEDED` inside the grace window changes nothing; `REUSED` after it revokes the whole family, exactly once even when replayed in parallel.
  - Unknown and idle-expired tokens are rejected without side effects; the absolute lifetime cap holds.
  - Sign-out revokes one family, idempotently. A refresh racing a sign-out never yields a usable token.
  - Account isolation. Password change revokes every family. A deactivated account cannot refresh.
  - Indistinguishable sign-in failures; the sign-in rate limit.
  - Over HTTP: one of 10 parallel refreshes wins and the rest are `REFRESH_TOKEN_SUPERSEDED` Problem Details.
- **RBAC (3.7):**
  - Denial without permission.
  - Roles reaching tokens and `CurrentUser`.
  - Concurrent role replacements: the last one wins and none fails.
  - Deactivation revokes the account's sessions but never the caller's own.
- **Integrations (3.8):**
  - **Cache:** entries and invalidations are shared between two app instances.
  - **Rate limiting:** 50 parallel increments yield every count once. One HTTP rate limit applies across both instances.
  - **Redis outage:** readiness reports not ready, rate-limited routes fail closed (`503`) and the cache degrades to the loader.
  - **Note reports:** a report completes through real Redis, and a report never answers `completed` without its result.

### Shared contract (3.6)

`contracts/reference-auth-api.json` is a byte-identical copy of `nextjs-starter` `contracts/openapi.json` at `e324252` (sha256 `c67b1b12…24fe46`).

`contract.spec.ts` compares the generated document with it:

- The three `/v1/auth/sessions*` operations and `/v1/users/me`.
- Request and response schemas, error codes and their examples.
- Bearer security.

A deliberate mutation (removing the `REUSED` example, a format, a `maxLength` and the `/users/me` security) produced three failures; the mutation was reverted.

The server requires passwords of at least 12 characters, where the reference allows 8; shorter passwords get the contract's `422`.

### Docker Compose (3.11)

`docker compose up --detach --build --wait`: `migrate` exited 0; `postgres`, `redis` and `api` are healthy. The journey against `http://127.0.0.1:3000` passed 14 of 14 checks:

- **Health:** readiness reports the database and Redis up.
- **Users:** register `201`, register again `409 EMAIL_TAKEN`, sign in `201`, `GET /v1/users/me` `200`.
- **Notes:** notes without a token answer `401` Problem Details; creating a note answers `201` with `Location`.
- **Refresh:** **10 parallel refreshes of one token: one `200`, nine `REFRESH_TOKEN_SUPERSEDED`**.
- **Reports:** a report answers `202` and completes with `{"totalNotes":6,"createdLast7Days":6}`.
- **Sign-out:** revoke `204`; refreshing after revoke answers `401 REFRESH_TOKEN_INVALID`.
- **Production:** `/docs/openapi.json` is `404` in production, and Helmet sets `nosniff`.

The container runs as user `node`, with a read-only root filesystem and all capabilities dropped. `docker compose stop api` exits with code 0. The `migrate` image runs Prisma 7.10.1 with `effect` 3.22.6. The `api` image is 1.05 GB (see the dependency ledger).

### Security checks (3.12)

- **actionlint** 1.7.12 on `.github/workflows/ci.yml`: no findings.
- **Renovate:** `renovate-config-validator --strict` reports "Config validated successfully".
- **Gitleaks** 8.30.1:
  - History scan: no leaks found.
  - Directory scan: flags only the git-ignored local `.env`.
- **`npm audit --omit=dev --audit-level=high`:** exit 0 after the `effect` override.
  - Remaining moderate advisories are accepted in [dependencies.md](dependencies.md).
- **`npm audit signatures`:** 884 packages have verified registry signatures, and 272 have verified attestations.

## Minimal profile

The starter was cloned at `caee990` and initialized with `.github/ci/init-minimal.json`:

- **Identity:** "Acme Inventory API", `acme-inventory`, database `acme_inventory`, Problem Details base `https://errors.acme.example/problems`.
- **Modules:** none.

- **`npm run init`:** exit 0.
  - Staging removed all six modules and generated the baseline migration from the remaining schema.
  - `npm run validate` and the identity and residue checks passed in staging.
  - Then the result was applied and `.starter-kit.json` was written with `"profile": "minimal"`.
- **Generated project:**
  - Dependencies: none of argon2, `@nestjs/jwt`, ioredis, BullMQ or OpenTelemetry.
  - Code: `src/integrations/` is absent and `src/modules/` holds only `notes`.
  - Schema: `prisma/schema` has only `core.prisma` and `notes.prisma`.
  - Compose services: `postgres`, `migrate` and `api`.
  - Text residue: no module marker or starter identity remains, apart from generic layer names.
- **Migrations and seeds:**
  - `npm run db:migrate` applied one migration; the database has only `_prisma_migrations` and `notes`.
  - The seed ran twice: exit 0 both times, still 2 notes.
- **`npm run test:coverage`:** 36 tests passed.
  - Statements 91.5%, branches 82.62%, functions 95.41%, lines 92.9%.
- **`npm run test:e2e`:** 3 tests passed. `npm audit --omit=dev --audit-level=high` exits 0.
- **Docker Compose:**
  - `migrate` exited 0 and `api` is healthy; readiness reports the database up.
  - `POST /v1/notes` answers `201`.
  - An unknown route answers `404` with `type` `https://errors.acme.example/problems/not-found`.
  - The removed auth, users and report routes answer `404`.
  - `docker compose stop api` exits 0.

## Full-profile initialization

The starter was cloned at `eb45e86` and initialized with:

- **Identity:** "Orbit Field API", `orbit-field`, `orbit_field`, `problemTypeBaseUrl: null`.
- **Modules:** all of them.

Results:

- `npm run init` exited 0 and kept the committed migration history.
- Only provenance lines name `nestjs-starter`.
- Migrate and seed twice: `notes=2 users=1 user_roles=1`, unchanged by the second run.
- `npm run validate` passed.
- `npm run test:coverage`: 88 tests, branches 85.79%, lines 93.93%.
- `npm run test:e2e`: 5 tests.
- Docker Compose journey: 14 of 14.

## Defects found by these checks and fixed

Each was fixed with a test that failed first, except where the fix is to tooling configuration:

- **Note report race:** the report endpoint answered `completed` with a `null` result when the job finished between reading the job and reading its state. A real-Redis polling test reproduced it in 3 of 3 runs; it passes 5 of 5 after the fix.
- **Concurrent role replacement:** it failed with unique violations. The fix is a transaction-scoped advisory lock per user.
- **Short passwords:** the users service accepted passwords below the minimum length.
- **Initialization:**
  - A line-tagged multi-line import was left half-removed.
  - The test support failed lint without Redis or auth.
  - Core extension points were reported by Knip when no module used them.
  - Tests hard-coded `about:blank` instead of the project's problem type base.
  - Marker prose remained in AGENTS.md and the architecture document.
  - Renovate kept groups of removed packages.
  - `.env.example` kept the starter package name.
  - The starter's own init tests ran in staging.
- **`effect` advisory:** GHSA-7589-6fvf-x4pw (high) through `@prisma/config` 7.10.1 was overridden to `effect` 3.22.6.

## Not run

- **Hosted GitHub Actions:** the workflow is validated by actionlint only.
- **Telemetry coverage:** ioredis and BullMQ spans were not asserted separately. The telemetry test checks HTTP, Express and database spans.
- **Platforms:** load and soak testing, multi-replica deployments behind a load balancer, and platforms other than macOS arm64 with Docker Desktop.

## Phase 3 independent review remediation (2026-12-11)

The original checkpoint above remains the record for the initial full and generated profiles.
Current runs used Node 26.15.0, npm 11.21.3, disposable PostgreSQL 18.7 and Redis 8.8.6.

| Finding | Regression evidence                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-3-1   | Real PostgreSQL rejects sign-in paused after password verification when either password change or deactivation commits first. No family is created. An existing family is revoked and the replacement credential can establish a fresh session. A database constraint forced revocation to fail and verified that the password update rolled back. Existing tests still verify one winner among 25 same-token rotations and refresh racing sign-out. |
| R-3-2   | All three starters vendor reference auth 2.0 with SHA-256 `dd61b46ccf332900c979b8979c2ceafa7fb69cbaa27405c99fbb1e5036092a7e`. Contract tests verify the 12–128 character registration boundary, short sign-in support and generated request constraints.                                                                                                                                                                                             |
| R-3-3   | A paused Redis miss resumed after invalidation by a second API instance and could not fill the replacement generation. Mutation tests verified the returned database row and cache invalidation.                                                                                                                                                                                                                                                     |
| R-3-4   | A real TCP interruption isolated the report producer from Redis while the worker stayed connected. Submission and polling returned 503 and recovered after forwarding resumed.                                                                                                                                                                                                                                                                       |
| R-3-5   | Tests with a disposable Git repository rejected intervening tracked and untracked edits and a changed clean HEAD. They verified that intervening file contents survived.                                                                                                                                                                                                                                                                             |
| R-3-6   | A second authenticated account received 404 for the owner's report. The auth-free test API successfully submitted and polled its reports.                                                                                                                                                                                                                                                                                                            |
| R-3-7   | Rendered Compose passed defaults `false` and `10` plus explicit overrides `1` and `17`.                                                                                                                                                                                                                                                                                                                                                              |
| R-3-8   | JWT tests rejected missing, malformed, future, expired and overlong timing claims. Issued tokens and the 900-second boundary passed.                                                                                                                                                                                                                                                                                                                 |
| R-3-9   | Generated OpenAPI and drift checks passed. Tests verified report Location, disabled-registration Problem Details, the 429 error code and Retry-After headers on throttled routes.                                                                                                                                                                                                                                                                    |

- Consolidated `npm run validate` passed 48 unit and 26 script tests, with format, lint,
  typecheck, Knip, Prisma and OpenAPI gates.
- `npm run test:coverage` passed 109 tests across 19 files with 94.55% line and 88.69% branch
  coverage. `npm run test:e2e` passed five tests across four files.
- React Native passed lint, typecheck, 77 auth tests and 16 stub tests. Next.js passed lint,
  typecheck, 84 auth tests and 18 stub tests.
- The pinned dependencies and Docker build steps are the same as the previous evidence.
  Hosted CI, real client integration and the existing Next.js and mobile release gates remain open.

Fresh minimal initialization from `3b25b28` completed all eight steps and staged validation.
The generated API contains only the core and notes routes and schema. Its new baseline
migration applied to a separately provisioned PostgreSQL database and migration status
reported it current. Minimal coverage passed 38 tests, with 93.17% lines and 84.07% branches.
Previous seed and minimal Docker results remain historical evidence.

## Phase 4 integration and quality (2026-12-11)

Node 26.15.0, Docker 29.8.2, PostgreSQL 18.7, Redis 8.8.6, macOS arm64.

- **Clients against this API:** the Compose stack, built from the optimized Dockerfile, served the
  Next.js live journeys (6 of 6 and 1 of 1) and the React Native live client (8 of 8). The run used
  60-second access tokens and `TRUST_PROXY=uniquelocal`.
- **Image (uncompressed, `docker image inspect`):**

  | Image     | Before        | After         | Change |
  | --------- | ------------- | ------------- | ------ |
  | `runtime` | 1,047,742,842 | 712,963,369   | −32%   |
  | `migrate` | 1,619,767,357 | 1,119,971,571 | −31%   |
  - The runtime image omits the Prisma CLI tree, TypeScript, npm and corepack.
  - It still runs as user `node` (uid 1000) on a read-only root file system.
  - `migrate` exited 0.
  - With `OTEL_EXPORTER_OTLP_ENDPOINT` set, a local receiver got HTTP, Express and Prisma spans and
    logs.

- **Regression test:** a sign-in paused inside its transaction holds the account row lock. A
  concurrent password change waits for it, then revokes the late session. The test fails when
  `FOR NO KEY UPDATE` is removed.
- **Gates:**
  - `npm run validate`: unit 48 of 48, scripts 26 of 26, OpenAPI drift.
  - `npm run test:coverage`: 110 of 110 (lines 94.71%, branches 88.94%).
  - `npm run test:e2e`: 5 of 5.
  - actionlint: no findings.
- **Not run:** hosted GitHub Actions.

For the Phase 4 delta review, the cached runtime and migration images served the targeted
proxy-backed browser and web/mobile outage checks in a disposable Compose stack. The browser
exercised the real NestJS per-address sign-in limit. `TRUST_PROXY=uniquelocal` is a test-only
setting for the Docker host gateway in this topology. Production deployments should follow the
[exact-peer guidance](deployment.md#production-checklist).

## Hosted CI (2026-12-12)

The repository is public and GitHub Actions runs on GitHub-hosted runners. At `dda4dba`, the
push run [48885250335](https://github.com/ufuktamson/nestjs-starter/actions/runs/48885250335) passed: checks with Gitleaks,
audits and every module selection; tests of the full and minimal profiles against PostgreSQL;
the Docker image build.

**Release v0.1.0 (2026-12-12).** `v0.1.0` is tagged on `e9e0ddf`. Its push run
[48953536432](https://github.com/ufuktamson/nestjs-starter/actions/runs/48953536432) passed every
job: checks, tests of both profiles and Docker. `create-tamson-app@0.1.0` from npm resolves this
tag by default.
