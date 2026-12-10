import 'reflect-metadata';

import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

import { AppModule } from './app.module.js';
import { configureApp } from './core/http/configure-app.js';
import { createApiDocument } from './openapi.js';

/**
 * Graceful shutdown is bounded: if closing hangs (for example, a worker waiting for an unreachable
 * Redis), the process exits non-zero before the orchestrator's kill deadline.
 */
const SHUTDOWN_DEADLINE_MS = 10_000;

function boundShutdown(): void {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      setTimeout(() => {
        process.stderr.write(
          `${JSON.stringify({ level: 'fatal', msg: 'shutdown deadline exceeded', signal })}\n`,
        );
        process.exit(1);
      }, SHUTDOWN_DEADLINE_MS).unref();
    });
  }
}

async function bootstrap(): Promise<void> {
  boundShutdown();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    // Until pino takes over, Nest's own messages are JSON lines too; startup errors reach the
    // handler below instead of aborting the process.
    bufferLogs: true,
    logger: new ConsoleLogger({ json: true, colors: false }),
    abortOnError: false,
  });
  const config = configureApp(app, () => createApiDocument(app));
  await app.listen(config.port, config.host);
}

bootstrap().catch((error: unknown) => {
  // The logger may not exist yet (for example, invalid configuration): one JSON line to stderr.
  // Connections opened before the failure would keep the process alive, so exit explicitly once
  // the line is written.
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    `${JSON.stringify({ level: 'fatal', msg: 'startup failed', error: message })}\n`,
    () => process.exit(1),
  );
});
