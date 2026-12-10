/**
 * Where cached values live. Core ships an in-memory store per process; the optional redis
 * integration supplies a shared store. Abstract class so that it works as an injection token.
 */
export abstract class CacheStore {
  abstract get(key: string): Promise<string | undefined>;
  abstract set(key: string, value: string, ttlSeconds: number): Promise<void>;
  abstract delete(key: string): Promise<void>;
}
