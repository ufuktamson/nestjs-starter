import { registerAs } from '@nestjs/config';
import { Matches } from 'class-validator';

import { optional, validateConfig } from '../../core/config/parse-env.js';

class RedisEnv {
  @Matches(/^rediss?:\/\/\S+$/, {
    message: 'REDIS_URL must be a redis:// or rediss:// URL',
  })
  url!: string;
}

export type RedisConfig = RedisEnv;

function loadRedisConfig(env: NodeJS.ProcessEnv): RedisConfig {
  return validateConfig('redis', RedisEnv, {
    url: optional(env.REDIS_URL) ?? '',
  });
}

export const redisConfig = registerAs('redis', (): RedisConfig =>
  loadRedisConfig(process.env),
);
