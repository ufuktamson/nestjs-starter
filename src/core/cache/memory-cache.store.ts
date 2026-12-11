import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { Clock } from '../time/clock.js';
import { CacheStore, type CacheEntry } from './cache-store.js';

const MAX_ENTRIES = 1000;

/** Bounded in-process store. Entries are evicted oldest-first and expire by the clock. */
@Injectable()
export class MemoryCacheStore extends CacheStore {
  private readonly entries = new Map<
    string,
    CacheEntry & { expiresAt: number }
  >();

  constructor(@Inject(Clock) private readonly clock: Clock) {
    super();
  }

  read(key: string, ttlSeconds: number): Promise<CacheEntry> {
    const current = this.entries.get(key);
    const now = this.clock.now().getTime();
    if (current && current.expiresAt > now)
      return Promise.resolve({
        generation: current.generation,
        value: current.value,
      });

    this.entries.delete(key);
    const entry = {
      generation: randomUUID(),
      value: undefined,
      expiresAt: now + ttlSeconds * 1000,
    };
    this.entries.set(key, entry);
    const oldest = this.entries.keys().next();
    if (this.entries.size > MAX_ENTRIES && !oldest.done)
      this.entries.delete(oldest.value);
    return Promise.resolve({ generation: entry.generation, value: undefined });
  }

  fill(
    key: string,
    generation: string,
    value: string,
    ttlSeconds: number,
  ): Promise<void> {
    const entry = this.entries.get(key);
    const now = this.clock.now().getTime();
    if (
      entry?.generation === generation &&
      entry.expiresAt > now &&
      entry.value === undefined
    ) {
      entry.value = value;
      entry.expiresAt = now + ttlSeconds * 1000;
    }
    return Promise.resolve();
  }

  delete(key: string): Promise<void> {
    this.entries.delete(key);
    return Promise.resolve();
  }
}
