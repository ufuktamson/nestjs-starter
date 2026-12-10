import { Inject, Injectable } from '@nestjs/common';

import { CacheStore } from '../../core/cache/cache-store.js';
import { REDIS, type Redis } from './redis.client.js';

const PREFIX = 'cache:';

/** Shared cache: every API instance sees the same entries and invalidations. */
@Injectable()
export class RedisCacheStore extends CacheStore {
  constructor(@Inject(REDIS) private readonly redis: Redis) {
    super();
  }

  async get(key: string): Promise<string | undefined> {
    return (await this.redis.get(PREFIX + key)) ?? undefined;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.redis.set(PREFIX + key, value, 'EX', ttlSeconds);
  }

  async delete(key: string): Promise<void> {
    await this.redis.del(PREFIX + key);
  }
}
