import { Injectable, Logger } from '@nestjs/common';

import { CacheStore } from './cache-store.js';

/**
 * Cache-aside helper over the configured store. The cache is an optimization: when the store
 * fails, the loader's result is returned and the failure is logged.
 */
@Injectable()
export class CacheService {
  private readonly logger = new Logger(CacheService.name);

  constructor(private readonly store: CacheStore) {}

  async getOrLoad<T>(
    key: string,
    ttlSeconds: number,
    load: () => Promise<T | null>,
  ): Promise<T | null> {
    const entry = await this.attempt('read', () =>
      this.store.read(key, ttlSeconds),
    );
    if (entry?.value !== undefined) return JSON.parse(entry.value) as T;
    const value = await load();
    if (entry && value !== null)
      await this.attempt('fill', () =>
        this.store.fill(
          key,
          entry.generation,
          JSON.stringify(value),
          ttlSeconds,
        ),
      );
    return value;
  }

  async delete(key: string): Promise<void> {
    await this.attempt('delete', () => this.store.delete(key));
  }

  private async attempt<T>(
    operation: string,
    run: () => Promise<T>,
  ): Promise<T | undefined> {
    try {
      return await run();
    } catch (error) {
      this.logger.warn({ err: error, operation }, 'cache store unavailable');
      return undefined;
    }
  }
}
