# Module: redis

Shared state for several API instances. Owns `src/integrations/redis/`, the Compose `redis` service (profile `redis`) and package `ioredis`.

- **Client:** one ioredis connection from `REDIS_URL` (required), failing fast while Redis is down (no offline queue); outage and recovery are logged once each.
- **Cache store:** replaces core's in-memory store (keys `cache:v2:*` with a TTL. Lua makes a fill conditional on its generation still being current. Invalidating a key discards that generation, including across processes).
- **Rate-limit store:** replaces core's in-memory store with a fixed-window counter and block evaluated atomically in one Lua script (keys `throttle:*`). While Redis is unreachable, rate-limited routes answer `503` (fail closed).
- **Readiness:** adds a `redis` check (`PING`).

Tests (`redis.int-spec.ts`, real Redis): cache entries and the rate limit shared by two application instances, 50 parallel increments counted exactly, blocking, and the outage behavior. Tests use Redis database 15 (`TEST_REDIS_URL`).
