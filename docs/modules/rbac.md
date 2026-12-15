# Module: rbac

With `npm run dev` running, use `node scripts/demo-admin.mjs` in another terminal. The demo creates a temporary local administrator, signs in, lists users through the protected API and removes the account. It prints only the result. Existing users keep their roles.

Roles and permissions. Owns `prisma/schema/rbac.prisma` (`user_roles`), `prisma/seed/rbac.ts` and `src/modules/rbac/`. Requires `auth`.

- Roles are stored per user; permissions are mapped from roles in code (`permissions.ts`): `admin` → `users:read`, `users:manage`; `support` → `users:read`. Unknown roles grant nothing.
- `@RequirePermissions(...)` on a handler requires every listed permission (`403 FORBIDDEN` otherwise). Roles travel in the access token and in `CurrentUser`; a role change reaches a client at its next refresh (15 minutes at most).
- Role replacement takes a per-user transaction-scoped advisory lock, so concurrent replacements serialize instead of failing.

| Endpoint                               | Permission     | Notes                                                                 |
| -------------------------------------- | -------------- | --------------------------------------------------------------------- |
| `GET /v1/admin/users`                  | `users:read`   | Cursor pagination, with roles                                         |
| `PUT /v1/admin/users/{id}/roles`       | `users:manage` | Replaces the roles; `404` for an unknown user                         |
| `POST /v1/admin/users/{id}/deactivate` | `users:manage` | Revokes every session of the user; `409` for the caller's own account |

Seed: gives `demo@example.com` the `admin` role when the `users` seed created it.
