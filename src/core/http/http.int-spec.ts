import { Controller, Get, Module, Post } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createTestApp,
  defaultProblemType,
  httpClient,
} from '../../../test/support/app.js';
import { CoreModule } from '../core.module.js';
import { Public } from './principal.js';

@Controller('probe')
class ProbeController {
  @Get('boom')
  @Public()
  boom(): never {
    throw new Error('database password is hunter2');
  }

  @Post('echo')
  @Public()
  echo(): { ok: true } {
    return { ok: true };
  }
}

/** Core alone, so these tests hold in every profile. */
@Module({ imports: [CoreModule.forRoot({})], controllers: [ProbeController] })
class CoreOnlyModule {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('core HTTP pipeline', () => {
  let app: NestExpressApplication | undefined;

  const start = async (env: Record<string, string> = {}) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    app = await createTestApp({ module: CoreOnlyModule });
    return httpClient(app);
  };
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('serves liveness and readiness with the database check', async () => {
    const http = await start();
    await http.get('/health/live').expect(200);
    const ready = await http.get('/health/ready').expect(200);
    expect(ready.body).toMatchObject({
      status: 'ok',
      info: { database: { status: 'up' } },
    });
  });

  it('reports not ready while the database is unreachable', async () => {
    const http = await start({
      DATABASE_URL: 'postgresql://app:secret@127.0.0.1:1/nowhere',
    });
    const ready = await http.get('/health/ready').expect(503);
    expect(ready.body).toMatchObject({
      code: 'NOT_READY',
      detail: 'Unavailable: database',
    });
    await http.get('/health/live').expect(200);
  });

  it('assigns, accepts and validates request IDs', async () => {
    const http = await start();
    const generated = await http.get('/health/live').expect(200);
    expect(generated.headers['x-request-id']).toMatch(UUID);

    const supplied = await http
      .get('/health/live')
      .set('X-Request-Id', 'client-abc_123')
      .expect(200);
    expect(supplied.headers['x-request-id']).toBe('client-abc_123');

    const hostile = await http
      .get('/nowhere')
      .set('X-Request-Id', 'bad id\twith spaces')
      .expect(404);
    expect(hostile.headers['x-request-id']).toMatch(UUID);
    expect(hostile.body).toMatchObject({
      requestId: String(hostile.headers['x-request-id']),
    });
  });

  it('answers unknown routes, bad JSON and large bodies with Problem Details', async () => {
    const http = await start();
    const missing = await http.get('/v1/nowhere?secret=1').expect(404);
    expect(missing.headers['content-type']).toContain(
      'application/problem+json',
    );
    expect(missing.body).toEqual({
      type: defaultProblemType('NOT_FOUND'),
      title: 'Not found',
      status: 404,
      instance: '/v1/nowhere',
      code: 'NOT_FOUND',
      requestId: expect.any(String) as string,
    });

    const malformed = await http
      .post('/v1/probe/echo')
      .set('Content-Type', 'application/json')
      .send('{"oops":')
      .expect(400);
    expect(malformed.body).toMatchObject({
      code: 'BAD_REQUEST',
      detail: 'The request body is not valid JSON.',
      requestId: expect.any(String) as string,
    });

    const large = await http
      .post('/v1/probe/echo')
      .send({ text: 'x'.repeat(200 * 1024) })
      .expect(413);
    expect(large.body).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
  });

  it('uses the configured problem type base URL', async () => {
    const http = await start({
      PROBLEM_TYPE_BASE_URL: 'https://errors.example.com/problems',
    });
    const missing = await http.get('/nowhere').expect(404);
    expect(missing.body).toMatchObject({
      type: 'https://errors.example.com/problems/not-found',
    });
  });

  it('shows the error message outside production only', async () => {
    const development = await start();
    const shown = await development.get('/v1/probe/boom').expect(500);
    expect(shown.body).toMatchObject({
      code: 'INTERNAL_ERROR',
      detail: 'database password is hunter2',
    });
    await app?.close();

    const production = await start({ NODE_ENV: 'production' });
    const hidden = await production.get('/v1/probe/boom').expect(500);
    expect(Object.keys(hidden.body as object).sort()).toEqual([
      'code',
      'requestId',
      'status',
      'title',
      'type',
    ]);
    expect(JSON.stringify(hidden.body)).not.toContain('hunter2');
    expect(hidden.body).toMatchObject({ code: 'INTERNAL_ERROR' });
  });

  it('sets security headers and hides the framework', async () => {
    const http = await start();
    const response = await http.get('/health/live').expect(200);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toContain(
      "default-src 'self'",
    );
    expect(response.headers['strict-transport-security']).toBeDefined();
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('allows CORS only for configured origins, without credentials', async () => {
    const http = await start({ CORS_ORIGINS: 'https://app.example.com' });
    const allowed = await http
      .options('/v1/probe/echo')
      .set('Origin', 'https://app.example.com')
      .set('Access-Control-Request-Method', 'POST')
      .expect(204);
    expect(allowed.headers['access-control-allow-origin']).toBe(
      'https://app.example.com',
    );
    expect(allowed.headers['access-control-allow-credentials']).toBeUndefined();

    const denied = await http
      .options('/v1/probe/echo')
      .set('Origin', 'https://evil.example.com')
      .set('Access-Control-Request-Method', 'POST');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('serves the OpenAPI document outside production unless enabled', async () => {
    const development = await start();
    const document = await development.get('/docs/openapi.json').expect(200);
    expect(document.body).toMatchObject({ openapi: '3.1.0' });
    await app?.close();

    const production = await start({ NODE_ENV: 'production' });
    await production.get('/docs/openapi.json').expect(404);
  });

  it('rate-limits globally with 429 and Retry-After, except health checks', async () => {
    const http = await start({ THROTTLE_LIMIT: '2' });
    await http.post('/v1/probe/echo').send({}).expect(201);
    await http.post('/v1/probe/echo').send({}).expect(201);
    const limited = await http.post('/v1/probe/echo').send({}).expect(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect(limited.body).toMatchObject({ code: 'RATE_LIMITED' });
    for (let index = 0; index < 5; index++) {
      await http.get('/health/live').expect(200);
    }
  });

  it('refuses to start with invalid configuration, naming every problem', async () => {
    await expect(start({ PORT: 'eighty', LOG_LEVEL: 'loud' })).rejects.toThrow(
      /core.*port.*logLevel|core.*logLevel.*port/s,
    );
  });
});
