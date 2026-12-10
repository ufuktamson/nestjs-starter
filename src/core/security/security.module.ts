import {
  Module,
  type DynamicModule,
  type ModuleMetadata,
  type Type,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import {
  ThrottlerModule,
  ThrottlerStorageService,
  seconds,
  type ThrottlerStorage,
} from '@nestjs/throttler';

import { coreConfig, type CoreConfig } from '../config/core.config.js';
import { AppThrottlerGuard } from './throttler.guard.js';

/** Injection token for the rate-limit store: in-memory by default, Redis when present. */
const THROTTLER_STORE = Symbol('THROTTLER_STORE');

export interface SecurityModuleOptions {
  imports?: ModuleMetadata['imports'];
  throttlerStorage?: Type<ThrottlerStorage>;
}

@Module({})
class ThrottlerStoreModule {
  static register(options: SecurityModuleOptions): DynamicModule {
    return {
      module: ThrottlerStoreModule,
      imports: options.imports ?? [],
      providers: [
        {
          provide: THROTTLER_STORE,
          useClass: options.throttlerStorage ?? ThrottlerStorageService,
        },
      ],
      exports: [THROTTLER_STORE],
    };
  }
}

@Module({})
export class SecurityModule {
  static forRoot(options: SecurityModuleOptions): DynamicModule {
    return {
      module: SecurityModule,
      imports: [
        ThrottlerModule.forRootAsync({
          imports: [ThrottlerStoreModule.register(options)],
          inject: [coreConfig.KEY, THROTTLER_STORE],
          useFactory: (config: CoreConfig, storage: ThrottlerStorage) => ({
            throttlers: [
              {
                name: 'default',
                ttl: seconds(config.throttleTtlSeconds),
                limit: config.throttleLimit,
              },
            ],
            storage,
          }),
        }),
      ],
      providers: [{ provide: APP_GUARD, useClass: AppThrottlerGuard }],
    };
  }
}
