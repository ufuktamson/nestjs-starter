# Module: auth

The reference auth API shared by the Tamson Starter Kits. Owns `prisma/schema/auth.prisma` (`auth_session_families`, `auth_refresh_tokens`), `src/modules/auth/` and `contracts/reference-auth-api.json` (vendored reference 2.0). Package: `@nestjs/jwt`. Requires `users`. Design: [architecture.md](../architecture.md#sessions-auth) and [ADR-0002](../adr/0002-custom-session-module-for-the-reference-auth-api.md).

| Endpoint                         | Operation        | Success            | Errors (`code`)                                                                                           |
| -------------------------------- | ---------------- | ------------------ | --------------------------------------------------------------------------------------------------------- |
| `POST /v1/auth/sessions`         | `createSession`  | `201 TokenPair`    | `401 INVALID_CREDENTIALS`, `422`, `429` (10 per minute per client)                                        |
| `POST /v1/auth/sessions/refresh` | `refreshSession` | `200 TokenPair`    | `401 REFRESH_TOKEN_INVALID`, `REFRESH_TOKEN_SUPERSEDED`, `REFRESH_TOKEN_REUSED`, `429` (30 per minute)    |
| `POST /v1/auth/sessions/revoke`  | `revokeSession`  | `204` (valid body) | `422`, `429`                                                                                              |
| `POST /v1/auth/password`         | `changePassword` | `204`              | `401 ACCESS_TOKEN_INVALID`, `401 INVALID_CREDENTIALS`, `422`, `429` (5 per minute); revokes every session |

Registration and password changes use the shared 12–128 character policy. Existing-account
sign-in retains its shorter-password support.

Every other route needs `Authorization: Bearer <accessToken>` unless its handler is marked `@Public()`.

| Variable                      | Default                               | Rule                                                   |
| ----------------------------- | ------------------------------------- | ------------------------------------------------------ |
| `JWT_ACCESS_SECRET`           | random per process outside production | Required in production: base64url of at least 32 bytes |
| `JWT_ISSUER`, `JWT_AUDIENCE`  | `nestjs-starter`                      | No spaces                                              |
| `ACCESS_TOKEN_TTL_SECONDS`    | 900                                   | 60–900                                                 |
| `REFRESH_TOKEN_TTL_SECONDS`   | 2592000 (30 days)                     | Absolute family lifetime                               |
| `REFRESH_TOKEN_IDLE_SECONDS`  | 604800 (7 days)                       | Per-token idle lifetime, at most the TTL               |
| `REFRESH_REUSE_GRACE_SECONDS` | 10                                    | 0–60                                                   |

Rotating the secret signs everybody out of their access tokens (refresh tokens keep working). Tests: `sessions.int-spec.ts` (25 parallel refreshes of one token against PostgreSQL, grace window, reuse, revocation, isolation, password change), `sessions.http.int-spec.ts`, `contract.spec.ts` and `test/e2e/auth-journey.e2e-spec.ts`.
