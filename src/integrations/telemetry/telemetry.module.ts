import { Module, type OnApplicationShutdown } from '@nestjs/common';

import { shutdownTelemetry } from './sdk.js';

/** Flushes pending spans when the application shuts down. */
@Module({})
export class TelemetryModule implements OnApplicationShutdown {
  async onApplicationShutdown(): Promise<void> {
    await shutdownTelemetry();
  }
}
