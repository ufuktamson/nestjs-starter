import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { ManualClock } from '../../../test/support/app.js';
import { CacheStore } from './cache-store.js';
import { CacheService } from './cache.service.js';
import { MemoryCacheStore } from './memory-cache.store.js';

class UnavailableStore extends CacheStore {
  get(): Promise<string | undefined> {
    return Promise.reject(new Error('down'));
  }
  set(): Promise<void> {
    return Promise.reject(new Error('down'));
  }
  delete(): Promise<void> {
    return Promise.reject(new Error('down'));
  }
}

describe('MemoryCacheStore', () => {
  it('expires entries by the clock', async () => {
    const clock = new ManualClock();
    const store = new MemoryCacheStore(clock);
    await store.set('k', 'v', 10);
    clock.advance(9);
    expect(await store.get('k')).toBe('v');
    clock.advance(1);
    expect(await store.get('k')).toBeUndefined();
  });

  it('evicts the oldest entries beyond 1000 and deletes on request', async () => {
    const store = new MemoryCacheStore(new ManualClock());
    for (let index = 0; index <= 1000; index++) {
      await store.set(`k${String(index)}`, String(index), 60);
    }
    expect(await store.get('k0')).toBeUndefined();
    expect(await store.get('k1000')).toBe('1000');
    await store.delete('k1000');
    expect(await store.get('k1000')).toBeUndefined();
  });
});

describe('CacheService', () => {
  it('loads once and then serves the cached value', async () => {
    const cache = new CacheService(new MemoryCacheStore(new ManualClock()));
    let loads = 0;
    const load = () => {
      loads++;
      return Promise.resolve({ n: loads });
    };
    expect(await cache.getOrLoad('k', 60, load)).toEqual({ n: 1 });
    expect(await cache.getOrLoad('k', 60, load)).toEqual({ n: 1 });
    await cache.delete('k');
    expect(await cache.getOrLoad('k', 60, load)).toEqual({ n: 2 });
    expect(
      await cache.getOrLoad('none', 60, () => Promise.resolve(null)),
    ).toBeNull();
  });

  it('falls back to the loader while the store is unavailable, and logs it', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const cache = new CacheService(new UnavailableStore());
    expect(await cache.getOrLoad('k', 60, () => Promise.resolve('fresh'))).toBe(
      'fresh',
    );
    await expect(cache.delete('k')).resolves.toBeUndefined();
    expect(
      warn.mock.calls.map(
        ([context]) => (context as { operation: string }).operation,
      ),
    ).toEqual(['get', 'set', 'delete']);
  });
});
