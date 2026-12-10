import { randomInt } from 'node:crypto';

import type { Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import supertest from 'supertest';

import { AppModule } from '../../src/app.module.js';
import { PrismaService } from '../../src/core/database/prisma.service.js';
import { configureApp } from '../../src/core/http/configure-app.js';
import { PROBLEM_TYPE_BASE_URL } from '../../src/core/openapi/api-info.js';
import { Clock } from '../../src/core/time/clock.js';
import { createApiDocument } from '../../src/openapi.js';

/** A clock that tests move explicitly, for expiry and grace-window boundaries. */
/**
 * The Problem Details `type` the app answers with by default: `about:blank`, or the project's base
 * URL (written by `npm run init`) followed by the kebab-case code.
 */
export function defaultProblemType(code: string): string {
  return PROBLEM_TYPE_BASE_URL === undefined
    ? 'about:blank'
    : `${PROBLEM_TYPE_BASE_URL}/${code.toLowerCase().replaceAll('_', '-')}`;
}

export class ManualClock extends Clock {
  private current = new Date();

  override now(): Date {
    return new Date(this.current);
  }

  advance(seconds: number): void {
    this.current = new Date(this.current.getTime() + seconds * 1000);
  }
}

/**
 * The real application (every module, real PostgreSQL and Redis) with the production HTTP
 * pipeline. Only the clock can be replaced, and a test may compose a smaller root module.
 */
export async function createTestApp(
  options: { clock?: Clock; module?: Type } = {},
): Promise<NestExpressApplication> {
  const builder = Test.createTestingModule({
    imports: [options.module ?? AppModule],
  });
  if (options.clock) builder.overrideProvider(Clock).useValue(options.clock);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    bufferLogs: true,
  });
  configureApp(app, () => createApiDocument(app));
  await app.init();
  return app;
}

/** Empties every application table (not the migration history) so tests start clean. */
export async function resetDatabase(
  app: NestExpressApplication,
): Promise<void> {
  const prisma = app.get(PrismaService);
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (tables.length === 0) return;
  const list = tables
    .map(({ tablename }) => `"${tablename.replaceAll('"', '""')}"`)
    .join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE ${list} CASCADE`);
}

/**
 * An HTTP client with its own address (X-Forwarded-For; tests run with TRUST_PROXY=1), so that
 * per-client rate limits do not leak between tests.
 */
export function httpClient(app: NestExpressApplication) {
  // 198.18.0.0/15 is reserved for benchmarking; random addresses keep test files independent.
  const address = `198.${String(18 + randomInt(2))}.${String(randomInt(256))}.${String(randomInt(1, 255))}`;
  const server = app.getHttpServer() as Parameters<typeof supertest>[0];
  const withAddress = <T extends supertest.Test>(test: T): T =>
    test.set('X-Forwarded-For', address);
  const agent = supertest(server);
  return {
    address,
    get: (url: string) => withAddress(agent.get(url)),
    post: (url: string) => withAddress(agent.post(url)),
    put: (url: string) => withAddress(agent.put(url)),
    patch: (url: string) => withAddress(agent.patch(url)),
    delete: (url: string) => withAddress(agent.delete(url)),
    options: (url: string) => withAddress(agent.options(url)),
  };
}
