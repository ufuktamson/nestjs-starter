# Deployment

The API is one container image plus PostgreSQL. No hosted or paid service is required.
<!-- @module redis:start -->

The `redis` module adds a Redis server.
<!-- @module redis:end -->

## Image

`Dockerfile` has two targets:

| Target              | Contents                                                                                            | Runs                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `runtime` (default) | `dist/` and production dependencies on `node:26.15.0-bookworm-slim` (pinned by digest), user `node` | `node --import ./dist/src/instrument.js dist/src/main.js` |
| `migrate`           | Prisma CLI, schema, committed migrations, OpenSSL and the schema engine                             | `prisma migrate deploy`, then exits                       |

No secret is used at build time: configuration is validated when the container starts. The image listens on `0.0.0.0:3000` (`HOST`, `PORT`) and has a `HEALTHCHECK` on `/health/live`. The runtime image is about 713 MB uncompressed: production dependencies without the Prisma CLI, and no npm or corepack. The `migrate` image (about 1.1 GB) carries the Prisma CLI and runs only `prisma migrate deploy`; see [dependencies.md](dependencies.md#maintenance-notes).

## Compose

`compose.yaml` is a local and self-hosting example: `postgres`, `migrate` (runs once, before the API) and `api`. `api` and `migrate` run with a read-only root file system, all capabilities dropped and `no-new-privileges`. Ports bind to `127.0.0.1` only. Compose forwards `TRUST_PROXY`, defaulting to `false`.
<!-- @module redis:start -->

The `redis` service belongs to the Compose profile `redis`, enabled by `COMPOSE_PROFILES=redis` in `.env`.
<!-- @module redis:end -->

```sh
cp .env.example .env    # set POSTGRES_PASSWORD (and DATABASE_URL for host tools)
docker compose up -d --build --wait
curl -s http://127.0.0.1:3000/health/ready
```

<!-- @module auth:start -->

Compose forwards `REFRESH_REUSE_GRACE_SECONDS`, defaulting to 10. `JWT_ACCESS_SECRET` is required in production; Compose refuses to start without it. Generate one with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`.

<!-- @module auth:end -->

## Production checklist

- Terminate TLS in front of the API (reverse proxy or load balancer) and set `TRUST_PROXY` to the hop count or proxy addresses so that client addresses (rate limits, logs) are correct. Never `true`.
- When the Next.js starter forwards visitor addresses, set `TRUST_PROXY` to the exact TCP peer address the API sees from Next.js, including any address translation, such as `172.20.0.4`. If the API also accepts traffic through its own edge, list that edge's exact address too. Use address lists for this topology, since the two paths can have different hop counts. Require each public edge to overwrite `X-Forwarded-For` with the verified client address and restrict direct access to Next.js to its edge. Keep `AUTH_FORWARD_CLIENT_ADDRESS=false` if that boundary cannot be enforced.
- Set `CORS_ORIGINS` to the exact browser origins that call the API, or leave it empty for server-to-server use.
- Keep `SWAGGER_ENABLED` unset (off in production) unless the documentation must be public.
- Run `migrate` (or `prisma migrate deploy`) before each new API version; migrations are forward-only.
- Probe `/health/live` for restarts and `/health/ready` for traffic. Allow at least 15 seconds for graceful shutdown.
- Ship stdout JSON logs to your log system; they contain request IDs and no secrets.
- Back up PostgreSQL. The Compose volume is a local example, not a backup.

<!-- @module redis:start -->

- Run Redis without eviction (`noeviction`) when the `queue` module is used, and on a private network. The Compose example keeps no persistence: queued jobs are lost on restart.

<!-- @module redis:end -->
<!-- @module telemetry:start -->

- Point `OTEL_EXPORTER_OTLP_ENDPOINT` at an OpenTelemetry Collector (`http://collector:4318`); traces stay off without it.

<!-- @module telemetry:end -->
