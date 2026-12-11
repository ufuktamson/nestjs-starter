import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { PrismaInstrumentation } from '@prisma/instrumentation';
import { register } from 'import-in-the-middle/register-hooks.mjs';

import type { TelemetryConfig } from './config.js';

const SDK = Symbol.for('tamson.telemetry.sdk');
type Store = typeof globalThis & { [SDK]?: NodeSDK | undefined };

/**
 * Starts tracing with an OTLP/HTTP exporter. The ESM loader hook must be registered before the
 * application is imported, which is why this runs from a module preloaded with `--import`.
 */
export function startTelemetry(
  config: TelemetryConfig & { endpoint: string },
): void {
  // Synchronous in-thread hooks (module.registerHooks); module.register() is deprecated in Node 26.
  register();
  const sdk = new NodeSDK({
    serviceName: config.serviceName,
    traceExporter: new OTLPTraceExporter({
      url: `${config.endpoint.replace(/\/$/, '')}/v1/traces`,
    }),
    instrumentations: [
      getNodeAutoInstrumentations({
        // File system and DNS spans are noise for an API; HTTP, Express, pg and pino stay on.
        // ioredis commands are traced too. // @module redis
        '@opentelemetry/instrumentation-fs': { enabled: false },
        '@opentelemetry/instrumentation-dns': { enabled: false },
        '@opentelemetry/instrumentation-net': { enabled: false },
      }),
      new PrismaInstrumentation(),
    ],
  });
  sdk.start();
  (globalThis as Store)[SDK] = sdk;
}

/** Flushes and stops the SDK, if it was started. */
export async function shutdownTelemetry(): Promise<void> {
  const store = globalThis as Store;
  const sdk = store[SDK];
  store[SDK] = undefined;
  await sdk?.shutdown();
}
