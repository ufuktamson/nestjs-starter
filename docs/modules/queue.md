# Module: queue

Background jobs with BullMQ. Owns `src/integrations/queue/` and packages `@nestjs/bullmq` and `bullmq`. Requires `redis` (same `REDIS_URL`, keys prefixed `queue:`).

Example: `POST /v1/note-reports` answers `202` with an opaque job ID and `Location`; a worker computes note statistics; `GET /v1/note-reports/{id}` answers `queued`, `running`, `failed` or `completed` with the result. Jobs are attempted 3 times with exponential backoff; completed jobs are kept for 24 hours (at most 1000), failed jobs for 7 days.

The worker runs in the API process. To scale it separately, start the same image with only the queue module in a second composition root. Redis must not evict keys (`noeviction`).
