import {
  Module,
  type DynamicModule,
  type ModuleMetadata,
  type Type,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import type { ThrottlerStorage } from '@nestjs/throttler';

import { CacheModule } from './cache/cache.module.js';
import type { CacheStore } from './cache/cache-store.js';
import { coreConfig } from './config/core.config.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { ProblemDetailsFilter } from './http/problem-details.filter.js';
import { createValidationPipe } from './http/validation.js';
import { LoggingModule } from './logging/logging.module.js';
import { SecurityModule } from './security/security.module.js';
import { Clock } from './time/clock.js';

export interface CoreModuleOptions {
  /** Modules that provide the stores below (for example the redis integration). */
  imports?: ModuleMetadata['imports'];
  /** Shared cache store; in-memory per process when omitted. */
  cacheStore?: Type<CacheStore>;
  /** Shared rate-limit store; in-memory per process when omitted. */
  throttlerStorage?: Type<ThrottlerStorage>;
}

@Module({ providers: [Clock], exports: [Clock] })
class ClockModule {}

/**
 * Everything every API needs. The composition root passes optional stores in; core never
 * imports an optional module.
 */
@Module({})
export class CoreModule {
  static forRoot(options: CoreModuleOptions = {}): DynamicModule {
    return {
      module: CoreModule,
      global: true,
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [coreConfig],
        }),
        ClockModule,
        LoggingModule,
        HealthModule,
        DatabaseModule,
        CacheModule.forRoot({
          ...(options.imports ? { imports: options.imports } : {}),
          ...(options.cacheStore ? { store: options.cacheStore } : {}),
        }),
        SecurityModule.forRoot({
          ...(options.imports ? { imports: options.imports } : {}),
          ...(options.throttlerStorage
            ? { throttlerStorage: options.throttlerStorage }
            : {}),
        }),
      ],
      providers: [
        { provide: APP_PIPE, useFactory: createValidationPipe },
        { provide: APP_FILTER, useClass: ProblemDetailsFilter },
      ],
      exports: [ClockModule],
    };
  }
}
