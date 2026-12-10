# ADR-0001: Vitest with SWC for an ESM NestJS application

- **Status:** Accepted
- **Date:** 2026-12-11
- **Context source:** engineering-standards ADR-0009 (test runner) and the Phase 3 spike

## Context

The standards prefer Jest for NestJS where it works, and Vitest when concrete evidence justifies it. NestJS 12 packages are ESM-only. The Phase 3 spike ran the same minimal application (one provider, one controller, a testing-module unit test and a Supertest test needing constructor metadata) four ways on Node.js 26.15.0 and TypeScript 6.0.3:

| Option                                | Result                                                           |
| ------------------------------------- | ---------------------------------------------------------------- |
| Jest 30.5 + `@swc/jest`, CommonJS     | Fails: "Must use import to load ES Module" for `@nestjs/testing` |
| Same with `--experimental-vm-modules` | Passes, with an experimental-feature warning on every run        |
| `ts-jest` 29.4                        | Fails without the flag; passes with it                           |
| Vitest 5.1 + `unplugin-swc` 2.0, ESM  | Passes without flags                                             |

## Decision

Use Vitest with `unplugin-swc` (decorator metadata through SWC, the same compiler as the build). Three Vitest projects: `unit`, `integration` and `e2e`. Coverage with `@vitest/coverage-v8`.

## Consequences

- No experimental Node.js flags in the test command.
- Vitest's inline SWC options repeat the build's `.swcrc` (the build excludes test files, which the Vitest plugin would otherwise honor).
- Revisit if Jest supports ESM without an experimental flag.
