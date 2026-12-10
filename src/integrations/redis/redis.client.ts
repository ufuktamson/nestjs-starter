import { Redis } from 'ioredis';

/** Injection token for the shared ioredis client. */
export const REDIS = Symbol('REDIS');

export function createRedisClient(
  url: string,
  options: { maxRetriesPerRequest: number | null } = {
    maxRetriesPerRequest: 2,
  },
): Redis {
  return new Redis(url, {
    ...options,
    // Fail fast while Redis is down instead of queueing commands indefinitely.
    enableOfflineQueue: options.maxRetriesPerRequest === null,
    connectTimeout: 5000,
    lazyConnect: false,
  });
}

export type { Redis };
