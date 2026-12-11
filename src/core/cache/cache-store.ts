export interface CacheEntry {
  generation: string;
  value: string | undefined;
}

/**
 * Core ships an in-memory store. Redis supplies the same operations across processes.
 * An invalidation discards the generation, so pending loaders cannot refill it.
 */
export abstract class CacheStore {
  abstract read(key: string, ttlSeconds: number): Promise<CacheEntry>;
  abstract fill(
    key: string,
    generation: string,
    value: string,
    ttlSeconds: number,
  ): Promise<void>;
  abstract delete(key: string): Promise<void>;
}
