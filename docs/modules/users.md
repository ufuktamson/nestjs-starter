# Module: users

Accounts. Owns `prisma/schema/users.prisma` (`users` table), `prisma/seed/users.ts` and `src/modules/users/`. Package: `argon2`.

| Endpoint           | Operation        | Notes                                                                                                         |
| ------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------- |
| `POST /v1/users`   | `registerUser`   | `201 CurrentUser`; `409 EMAIL_TAKEN`; `422`; `404` when `REGISTRATION_ENABLED=false`; 5 per minute per client |
| `GET /v1/users/me` | `getCurrentUser` | `200 CurrentUser`; `401 ACCESS_TOKEN_INVALID` (needs `auth`)                                                  |

- Emails are trimmed and lowercased, unique in the database (a concurrent duplicate registration gets `409`, tested against PostgreSQL).
- Passwords: 12 to 128 characters, no composition rules, a built-in common-password list, argon2id with 19 MiB memory, 2 iterations and parallelism 1. Unknown emails take as long as wrong passwords (a dummy hash is verified).
- Deactivated accounts cannot sign in and `GET /v1/users/me` answers `401`.
- Seed: `SEED_USER_PASSWORD` (12–128 characters) creates `demo@example.com`; without it no user is seeded.

Configuration: `REGISTRATION_ENABLED` (default `true`). Removal: `npm run init` without `users` (also removes `auth` and `rbac`, which require it).
