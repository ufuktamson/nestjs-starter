import {
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { ReadinessRegistry } from '../../core/health/readiness-registry.js';
import { redisConfig, type RedisConfig } from './config.js';
import { createRedisClient, REDIS, type Redis } from './redis.client.js';
import { RedisCacheStore } from './redis-cache.store.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';

/**
 * Logs an outage once and the recovery once, through the application logger. Without an `error`
 * listener ioredis prints every failed reconnection to stderr.
 */
function reportConnectionState(client: Redis, logger: Logger): void {
  let down = false;
  client.on('error', (error: Error) => {
    if (down) return;
    down = true;
    logger.warn({ err: error }, 'Redis unavailable; retrying');
  });
  client.on('ready', () => {
    if (!down) return;
    down = false;
    logger.log('Redis available again');
  });
}

@Global()
@Module({
  imports: [ConfigModule.forFeature(redisConfig)],
  providers: [
    {
      provide: REDIS,
      inject: [redisConfig.KEY],
      useFactory: (config: RedisConfig) => {
        const client = createRedisClient(config.url);
        reportConnectionState(client, new Logger('Redis'));
        return client;
      },
    },
    RedisCacheStore,
    RedisThrottlerStorage,
  ],
  exports: [REDIS, RedisCacheStore, RedisThrottlerStorage],
})
export class RedisModule implements OnModuleInit, OnApplicationShutdown {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly readiness: ReadinessRegistry,
  ) {}

  onModuleInit(): void {
    this.readiness.register('redis', async () => {
      await this.redis.ping();
    });
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.redis.status !== 'end')
      await this.redis.quit().catch(() => {
        this.redis.disconnect();
      });
  }
}
