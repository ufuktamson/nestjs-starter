import { Inject, Injectable } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';

import { AppException } from '../../core/http/app-exception.js';
import { REDIS, type Redis } from './redis.client.js';

const PREFIX = 'throttle:';

/**
 * Fixed-window counter with blocking, evaluated atomically in Redis, so that limits hold across
 * API instances. Returns [hits, msUntilWindowEnds, blocked (0|1), msUntilBlockEnds].
 */
const INCREMENT = `
local hits_key = KEYS[1]
local block_key = KEYS[2]
local ttl = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local block = tonumber(ARGV[3])
local block_ttl = redis.call('PTTL', block_key)
if block_ttl > 0 then
  local hits = tonumber(redis.call('GET', hits_key) or '0')
  return { hits, math.max(redis.call('PTTL', hits_key), 0), 1, block_ttl }
end
local hits = redis.call('INCR', hits_key)
if hits == 1 then redis.call('PEXPIRE', hits_key, ttl) end
local window = redis.call('PTTL', hits_key)
if window < 0 then
  redis.call('PEXPIRE', hits_key, ttl)
  window = ttl
end
if hits > limit then
  redis.call('SET', block_key, '1', 'PX', block)
  return { hits, window, 1, block }
end
return { hits, window, 0, 0 }
`;

@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ) {
    const base = `${PREFIX}${throttlerName}:${key}`;
    let result: [number, number, number, number];
    try {
      result = (await this.redis.eval(
        INCREMENT,
        2,
        `${base}:hits`,
        `${base}:block`,
        ttl,
        limit,
        blockDuration,
      )) as [number, number, number, number];
    } catch (error) {
      // Fail closed: without the shared counter, limits (sign-in included) cannot be enforced.
      throw new AppException(
        503,
        'SERVICE_UNAVAILABLE',
        'Service temporarily unavailable',
        { cause: error },
      );
    }
    const [totalHits, windowMs, blocked, blockMs] = result;
    return {
      totalHits,
      timeToExpire: Math.ceil(windowMs / 1000),
      isBlocked: blocked === 1,
      timeToBlockExpire: Math.ceil(blockMs / 1000),
    };
  }
}
