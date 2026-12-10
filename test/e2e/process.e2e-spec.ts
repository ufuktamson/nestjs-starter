import { describe, expect, it } from 'vitest';

import {
  GRACEFUL_STOP,
  launch,
  logLines,
  productionEnv,
  startServer,
} from '../support/server.js';

const serviceEnv = () => ({
  DATABASE_URL: process.env.DATABASE_URL ?? '',
  REDIS_URL: process.env.REDIS_URL ?? '', // @module redis
});

describe('the built server process', () => {
  it('runs in production with JSON logs, request IDs and a graceful SIGTERM', async () => {
    const server = await startServer({ ...productionEnv(), ...serviceEnv() });
    const ready = await fetch(`${server.url}/health/ready`, {
      headers: { 'x-request-id': 'e2e-request-0001' },
    });
    expect(ready.status).toBe(200);
    expect(ready.headers.get('x-request-id')).toBe('e2e-request-0001');
    const docs = await fetch(`${server.url}/docs/openapi.json`);
    expect(docs.status).toBe(404);
    const failing = await fetch(`${server.url}/v1/nowhere`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer secret-token-value',
      },
      body: JSON.stringify({ password: 'hunter2-hunter2' }),
    });
    expect(failing.status).toBeGreaterThanOrEqual(400);

    expect(await server.stop()).toEqual(GRACEFUL_STOP);
    const lines = logLines(server.output());
    const request = lines.find(
      (line) =>
        (line.req as { id?: string } | undefined)?.id === 'e2e-request-0001',
    );
    expect(request).toMatchObject({
      level: 30,
      req: { method: 'GET', url: '/health/ready' },
      res: { statusCode: 200 },
    });
    const text = server.output() + server.errors();
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('secret-token-value');
    expect(server.errors()).toBe('');
  });

  it('exits non-zero with a readable message on invalid configuration', async () => {
    const running = launch({
      ...productionEnv(),
      ...serviceEnv(),
      PORT: 'eighty',
      LOG_FORMAT: 'pretty',
    });
    expect(await running.exited).toEqual({ code: 1, signal: null });
    // Every line is JSON; the last one names every problem.
    const lines = logLines(running.errors());
    const fatal = lines.at(-1);
    expect(fatal).toMatchObject({ level: 'fatal', msg: 'startup failed' });
    expect(String(fatal?.error)).toMatch(/Invalid core configuration/);
    expect(String(fatal?.error)).toMatch(/PORT must be an integer/);
    // Nest's own startup messages are JSON lines as well (logLines throws otherwise).
    expect(() => logLines(running.output())).not.toThrow();
  });
});
