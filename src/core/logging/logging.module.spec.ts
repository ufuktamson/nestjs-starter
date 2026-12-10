import type { IncomingMessage, ServerResponse } from 'node:http';
import { Writable } from 'node:stream';

import { pino } from 'pino';
import { describe, expect, it } from 'vitest';

import { REDACTED_PATHS, requestId } from './logging.module.js';

const request = (headers: Record<string, string> = {}) =>
  ({ headers }) as IncomingMessage & { id?: string };
const response = () => {
  const headers: Record<string, unknown> = {};
  return {
    headers,
    setHeader: (name: string, value: unknown) => {
      headers[name] = value;
    },
  } as unknown as ServerResponse & { headers: Record<string, unknown> };
};

describe('requestId', () => {
  it('reuses a well-formed incoming ID and echoes it', () => {
    const req = request({ 'x-request-id': 'trace-1234.abc' });
    const res = response();
    expect(requestId(req, res)).toBe('trace-1234.abc');
    expect(res.headers['x-request-id']).toBe('trace-1234.abc');
    expect(requestId(req, response())).toBe('trace-1234.abc');
  });

  it('replaces missing, short, long or unsafe IDs with a UUID', () => {
    for (const incoming of [
      undefined,
      'short',
      'x'.repeat(129),
      'a b c d e f g h',
      'id\nInjected: 1',
    ]) {
      const id = requestId(
        request(incoming === undefined ? {} : { 'x-request-id': incoming }),
        response(),
      );
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
    }
  });
});

describe('log redaction', () => {
  it('censors credentials, tokens and secrets at any supported depth', () => {
    const lines: string[] = [];
    const logger = pino(
      { redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' } },
      new Writable({
        write(chunk: Buffer, _encoding, done) {
          lines.push(chunk.toString());
          done();
        },
      }),
    );
    logger.info({
      req: { headers: { authorization: 'Bearer abc', cookie: 'sid=1' } },
      password: 'p1',
      body: {
        refreshToken: 'r1',
        nested: { accessToken: 'a1', newPassword: 'p2' },
      },
      secret: 's1',
    });
    const output = lines.join('');
    for (const value of ['Bearer abc', 'sid=1', 'p1', 'r1', 'a1', 'p2', 's1']) {
      expect(output).not.toContain(`"${value}"`);
    }
    expect(output).toContain('[REDACTED]');
  });
});
