# Security policy

## Reporting a vulnerability

Report suspected vulnerabilities privately to the repository owner, for example through the hosting platform's private vulnerability reporting once the repository is published. Do not open a public issue. Include the affected version or commit, the steps to reproduce and the impact you expect. You will receive an acknowledgement and, when a fix is released, credit if you want it.

## Supported versions

Only the latest commit on the default branch receives fixes.

## Security design

What this API does by default, and where it is implemented ([docs/architecture.md](docs/architecture.md#security)):

- **Configuration:** every variable is validated at startup and production refuses development conveniences (pretty logs, generated secrets); an invalid deployment exits with a readable message (`src/core/config/`).
- **Errors:** RFC 9457 Problem Details; production 5xx bodies carry no internal message or stack trace (`src/core/http/problem-details.filter.ts`).
- **Logs:** JSON lines without request bodies; credentials, cookies and token fields are redacted centrally (`src/core/logging/`).
- **HTTP:** Helmet headers, an exact-origin CORS allowlist without credentials, a JSON body limit, an explicit `trust proxy` setting and rate limiting with `429` and `Retry-After` (`src/core/http/`, `src/core/security/`).
- **Input:** global validation rejects unknown properties and invalid values with `422` (`src/core/http/validation.ts`).

<!-- @module users:start -->

- **Passwords:** argon2id (19 MiB, 2 iterations, parallelism 1), 12 to 128 characters, a common-password list; sign-in failures do not reveal whether an account exists (`src/modules/users/`).

<!-- @module users:end -->
<!-- @module auth:start -->

- **Sessions:** HS256 access tokens of at most 15 minutes with pinned algorithm, issuer and audience; opaque 256-bit refresh tokens stored only as SHA-256 hashes; atomic rotation in one PostgreSQL transaction, reuse detection that revokes the token family, revocation on sign-out, password change and deactivation; a deny-by-default guard (`src/modules/auth/`). Access tokens stay valid until they expire: there is no denylist (documented trade-off).

<!-- @module auth:end -->
<!-- @module rbac:start -->

- **Authorization:** permissions derived from roles in code, checked by a guard; unknown roles grant nothing (`src/modules/rbac/`).

<!-- @module rbac:end -->
<!-- @module redis:start -->

- **Rate limits across instances:** counters live in Redis and fail closed (`503`) while Redis is unreachable (`src/integrations/redis/`).

<!-- @module redis:end -->

- **Container:** non-root user, read-only root file system in Compose, no build-time secrets, a health check.
- **Supply chain:** exact or caret-pinned versions with a committed lockfile; install scripts disabled unless reviewed (`package.json` `allowScripts`); Gitleaks, `npm audit` and signature verification in CI; Renovate with a minimum release age.

## Not provided

TLS termination (use a reverse proxy or the platform's load balancer), a web application firewall, secret storage, audit logging and backups are deployment concerns ([docs/deployment.md](docs/deployment.md)).
