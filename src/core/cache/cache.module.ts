import {
  Global,
  Module,
  type DynamicModule,
  type ModuleMetadata,
  type Type,
} from '@nestjs/common';

import { CacheService } from './cache.service.js';
import { CacheStore } from './cache-store.js';
import { MemoryCacheStore } from './memory-cache.store.js';

export interface CacheModuleOptions {
  imports?: ModuleMetadata['imports'];
  store?: Type<CacheStore>;
}

@Global()
@Module({})
export class CacheModule {
  static forRoot(options: CacheModuleOptions): DynamicModule {
    return {
      module: CacheModule,
      imports: options.imports ?? [],
      providers: [
        { provide: CacheStore, useClass: options.store ?? MemoryCacheStore },
        CacheService,
      ],
      exports: [CacheService],
    };
  }
}
