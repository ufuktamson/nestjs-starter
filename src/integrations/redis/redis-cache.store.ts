import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { CacheStore, type CacheEntry } from '../../core/cache/cache-store.js';
import { REDIS, type Redis } from './redis.client.js';

// Each generation and its value share one key. DEL also discards the fill authorization.
const PREFIX = 'cache:v2:';

const READ = `
local generation = redis.call('HGET', KEYS[1], 'generation')
if not generation then
  generation = ARGV[1]
  redis.call('HSET', KEYS[1], 'generation', generation)
  redis.call('EXPIRE', KEYS[1], ARGV[2])
end
return { generation, redis.call('HGET', KEYS[1], 'value') }
`;

const FILL = `
if redis.call('HGET', KEYS[1], 'generation') == ARGV[1]
    and redis.call('HSETNX', KEYS[1], 'value', ARGV[2]) == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[3])
end
return 0
`;

@Injectable()
export class RedisCacheStore extends CacheStore {
  constructor(@Inject(REDIS) private readonly redis: Redis) {
    super();
  }

  async read(key: string, ttlSeconds: number): Promise<CacheEntry> {
    const [generation, value] = (await this.redis.eval(
      READ,
      1,
      PREFIX + key,
      randomUUID(),
      ttlSeconds,
    )) as [string, string | null];
    return { generation, value: value ?? undefined };
  }

  async fill(
    key: string,
    generation: string,
    value: string,
    ttlSeconds: number,
  ): Promise<void> {
    await this.redis.eval(FILL, 1, PREFIX + key, generation, value, ttlSeconds);
  }

  async delete(key: string): Promise<void> {
    await this.redis.del(PREFIX + key);
  }
}
