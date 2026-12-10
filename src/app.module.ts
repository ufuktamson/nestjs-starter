import { Module } from '@nestjs/common';

import { CoreModule } from './core/core.module.js';
import { QueueModule } from './integrations/queue/index.js'; // @module queue
// @module redis:start
import {
  RedisCacheStore,
  RedisModule,
  RedisThrottlerStorage,
} from './integrations/redis/index.js';
// @module redis:end
import { TelemetryModule } from './integrations/telemetry/index.js'; // @module telemetry
import { AuthModule } from './modules/auth/index.js'; // @module auth
import { NotesModule } from './modules/notes/index.js';
import { RbacModule } from './modules/rbac/index.js'; // @module rbac
import { UsersModule } from './modules/users/index.js'; // @module users

/**
 * Composition root: the only place that knows which modules exist. Lines tagged `@module` are
 * removed by `npm run init` together with the module.
 */
@Module({
  imports: [
    CoreModule.forRoot({
      // @module redis:start
      imports: [RedisModule],
      cacheStore: RedisCacheStore,
      throttlerStorage: RedisThrottlerStorage,
      // @module redis:end
    }),
    NotesModule,
    UsersModule, // @module users
    AuthModule, // @module auth
    RbacModule, // @module rbac
    QueueModule, // @module queue
    TelemetryModule, // @module telemetry
  ],
})
export class AppModule {}
