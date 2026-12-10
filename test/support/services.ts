/**
 * Service URLs for integration and end-to-end tests. Tests never touch the development database:
 * they use `<database>_test` (or TEST_DATABASE_URL, whose database name must end in `_test`).
 */
const TEST_SUFFIX = '_test';

function testDatabaseUrl(env: NodeJS.ProcessEnv): string | undefined {
  if (env.TEST_DATABASE_URL !== undefined && env.TEST_DATABASE_URL !== '') {
    const url = new URL(env.TEST_DATABASE_URL);
    if (!url.pathname.endsWith(TEST_SUFFIX)) {
      throw new Error(
        `TEST_DATABASE_URL must name a database ending in ${TEST_SUFFIX}`,
      );
    }
    return url.toString();
  }
  if (env.DATABASE_URL === undefined || env.DATABASE_URL === '')
    return undefined;
  const url = new URL(env.DATABASE_URL);
  url.pathname = `${url.pathname.replace(/\/$/, '')}${TEST_SUFFIX}`;
  return url.toString();
}

// @module redis:start
function testRedisUrl(env: NodeJS.ProcessEnv): string | undefined {
  if (env.TEST_REDIS_URL !== undefined && env.TEST_REDIS_URL !== '')
    return env.TEST_REDIS_URL;
  if (env.REDIS_URL === undefined || env.REDIS_URL === '') return undefined;
  const url = new URL(env.REDIS_URL);
  url.pathname = '/15';
  return url.toString();
}
// @module redis:end

/**
 * The environment of the integration and e2e projects, or the names of the missing variables.
 * TRUST_PROXY=1 lets each test act as its own client through X-Forwarded-For, so per-route rate
 * limits apply per test; the rate-limit tests reuse one address on purpose.
 */
export function testServiceEnv(env: NodeJS.ProcessEnv): {
  env: Record<string, string>;
  missing: string[];
} {
  const values: Record<string, string | undefined> = {
    DATABASE_URL: testDatabaseUrl(env),
    REDIS_URL: testRedisUrl(env), // @module redis
  };
  const missing = Object.entries(values)
    .filter(([, value]) => value === undefined)
    .map(([name]) => name);
  return {
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      LOG_FORMAT: 'json',
      TRUST_PROXY: '1',
      ...(Object.fromEntries(
        Object.entries(values).filter(([, value]) => value !== undefined),
      ) as Record<string, string>),
    },
    missing,
  };
}
