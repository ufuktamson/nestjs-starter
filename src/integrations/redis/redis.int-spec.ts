import { Module } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createTestApp, httpClient } from '../../../test/support/app.js';
import { CacheService } from '../../core/cache/cache.service.js';
import { CoreModule } from '../../core/core.module.js';
import { NotesModule } from '../../modules/notes/index.js';
import { RedisModule } from './redis.module.js';
import { REDIS, type Redis } from './redis.client.js';
import { RedisCacheStore } from './redis-cache.store.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';

describe('redis shared by two API instances', () => {
  let first: NestExpressApplication;
  let second: NestExpressApplication;

  beforeAll(async () => {
    vi.stubEnv('THROTTLE_LIMIT', '3');
    first = await createTestApp();
    second = await createTestApp();
  });
  afterAll(async () => {
    await Promise.all([first.close(), second.close()]);
  });

  it('shares cache entries and invalidations', async () => {
    const key = `test:${String(Date.now())}`;
    const { generation } = await first.get(RedisCacheStore).read(key, 60);
    await first.get(RedisCacheStore).fill(key, generation, '"one"', 60);
    expect((await second.get(RedisCacheStore).read(key, 60)).value).toBe(
      '"one"',
    );
    expect(
      await first.get<Redis>(REDIS).ttl(`cache:v2:${key}`),
    ).toBeGreaterThan(55);
    await second.get(RedisCacheStore).delete(key);
    expect(
      (await first.get(RedisCacheStore).read(key, 60)).value,
    ).toBeUndefined();
  });

  it('does not repopulate a stale miss after another instance invalidates', async () => {
    const key = 'test:invalidate-in-flight';
    const started = Promise.withResolvers<undefined>();
    const finish = Promise.withResolvers<string>();
    const reader = first.get(CacheService);
    const writer = second.get(CacheService);
    const pending = reader.getOrLoad(key, 60, () => {
      started.resolve(undefined);
      return finish.promise;
    });
    await started.promise;
    await writer.delete(key);
    const replacement = await second.get(RedisCacheStore).read(key, 60);
    finish.resolve('previous');
    expect(await pending).toBe('previous');
    expect(await second.get(RedisCacheStore).read(key, 60)).toEqual(
      replacement,
    );
    expect(await reader.getOrLoad(key, 60, () => Promise.resolve('new'))).toBe(
      'new',
    );
  });

  it('counts atomically: 50 parallel increments yield every count once', async () => {
    const key = `parallel-${String(Date.now())}`;
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        (index % 2 === 0 ? first : second)
          .get(RedisThrottlerStorage)
          .increment(key, 60_000, 1000, 60_000, 'default'),
      ),
    );
    expect(
      results.map((result) => result.totalHits).sort((a, b) => a - b),
    ).toEqual(Array.from({ length: 50 }, (_, index) => index + 1));
    expect(results.every((result) => !result.isBlocked)).toBe(true);
  });

  it('blocks a client after the limit for the block duration', async () => {
    const storage = first.get(RedisThrottlerStorage);
    const key = `block-${String(Date.now())}`;
    for (let hit = 1; hit <= 2; hit++) {
      expect(
        (await storage.increment(key, 60_000, 2, 5_000, 'default')).isBlocked,
      ).toBe(false);
    }
    const blocked = await storage.increment(key, 60_000, 2, 5_000, 'default');
    expect(blocked).toMatchObject({ isBlocked: true, timeToBlockExpire: 5 });
    const still = await storage.increment(key, 60_000, 2, 5_000, 'default');
    expect(still.isBlocked).toBe(true);
    expect(still.totalHits).toBe(3);
  });

  it('enforces one HTTP rate limit across both instances', async () => {
    const one = httpClient(first);
    const address = one.address;
    const responses = [];
    for (const app of [first, second, first, second]) {
      const response = await httpClient(app)
        .get('/v1/notes')
        .set('X-Forwarded-For', address);
      responses.push(response.status);
    }
    expect(responses.slice(0, 3)).not.toContain(429);
    expect(responses[3]).toBe(429);
  });
});

/** Core with the Redis stores and one throttled module, without the other integrations. */
@Module({
  imports: [
    CoreModule.forRoot({
      imports: [RedisModule],
      cacheStore: RedisCacheStore,
      throttlerStorage: RedisThrottlerStorage,
    }),
    NotesModule,
  ],
})
class RedisOnlyModule {}

describe('redis unavailable', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    // Nothing listens on port 1: the client keeps retrying in the background.
    vi.stubEnv('REDIS_URL', 'redis://127.0.0.1:1/0');
    app = await createTestApp({ module: RedisOnlyModule });
  });
  afterAll(async () => {
    app.get<Redis>(REDIS).disconnect();
    await app.close();
  });

  it('reports not ready, fails rate-limited routes closed and degrades the cache', async () => {
    const http = httpClient(app);
    const ready = await http.get('/health/ready').expect(503);
    expect(ready.body).toMatchObject({
      code: 'NOT_READY',
      detail: expect.stringContaining('redis') as string,
    });
    await http.get('/health/live').expect(200);

    const limited = await http.get('/v1/notes').expect(503);
    expect(limited.body).toMatchObject({ code: 'SERVICE_UNAVAILABLE' });

    const loaded = await app
      .get(CacheService)
      .getOrLoad('k', 60, () => Promise.resolve({ fresh: true }));
    expect(loaded).toEqual({ fresh: true });
  });
});
