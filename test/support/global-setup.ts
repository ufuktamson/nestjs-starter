import { execFileSync } from 'node:child_process';

import type { TestProject } from 'vitest/node';

import { Redis } from 'ioredis'; // @module redis

const SERVICE_PROJECTS = new Set(['integration', 'e2e']);

/**
 * Before integration or e2e tests: applies the committed migrations to `<database>_test` (Prisma
 * creates the database when it does not exist) and empties the test Redis database. Nothing is
 * dropped: test files empty the tables they use (`resetDatabase`).
 */
export default async function setup(project: TestProject): Promise<void> {
  const selected = project.vitest.projects.filter((candidate) =>
    SERVICE_PROJECTS.has(candidate.name),
  );
  const first = selected[0];
  if (first === undefined) return;
  const env = first.config.env as Record<string, string | undefined>;
  const missing = env.MISSING_SERVICES;
  if (missing !== undefined && missing !== '') {
    throw new Error(
      `Integration and e2e tests need ${missing} (docker compose up -d postgres redis, see README).`,
    );
  }
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: env.DATABASE_URL },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  // @module redis:start
  const redis = new Redis(env.REDIS_URL ?? '', { lazyConnect: true });
  await redis.connect();
  await redis.flushdb();
  await redis.quit();
  // @module redis:end
}
