import { createHmac } from 'node:crypto';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createTestApp,
  defaultProblemType,
  httpClient,
  ManualClock,
  resetDatabase,
} from '../../../test/support/app.js';
import { signedInUser, TEST_PASSWORD } from '../../../test/support/auth.js';
import { authConfig, type AuthConfig } from './config.js';

interface TokenPair {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  tokenType: string;
}

const decode = (part: string) =>
  JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;

const sign = (header: object, payload: object, secret: string) => {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const body = `${encode(header)}.${encode(payload)}`;
  return `${body}.${createHmac('sha256', Buffer.from(secret, 'base64url')).update(body).digest('base64url')}`;
};

describe('reference auth API over HTTP', () => {
  const clock = new ManualClock();
  let app: NestExpressApplication;
  let config: AuthConfig;

  beforeAll(async () => {
    app = await createTestApp({ clock });
    config = app.get<AuthConfig>(authConfig.KEY);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetDatabase(app);
  });

  it('signs in with a contract-shaped token pair and minimal claims', async () => {
    const { user } = await signedInUser(app, 'alice@example.com');
    const response = await httpClient(app)
      .post('/v1/auth/sessions')
      .send({
        email: 'ALICE@example.com',
        password: TEST_PASSWORD,
        deviceName: 'Pixel',
      })
      .expect(201);
    const pair = response.body as TokenPair;
    expect(Object.keys(pair).sort()).toEqual([
      'accessToken',
      'accessTokenExpiresAt',
      'refreshToken',
      'refreshTokenExpiresAt',
      'tokenType',
    ]);
    expect(pair.tokenType).toBe('Bearer');
    expect(new Date(pair.accessTokenExpiresAt).toISOString()).toBe(
      pair.accessTokenExpiresAt,
    );

    const [header, payload] = pair.accessToken
      .split('.')
      .map((part, index) => (index < 2 ? decode(part) : {}));
    expect(header).toEqual({ alg: 'HS256', typ: 'JWT' });
    expect(Object.keys(payload ?? {}).sort()).toEqual([
      'aud',
      'exp',
      'iat',
      'iss',
      'jti',
      'roles',
      'sub',
    ]);
    expect(payload).toMatchObject({ sub: user.id, roles: [] });
    const lifetime = Number(payload?.exp) - Number(payload?.iat);
    expect(lifetime).toBe(config.accessTokenTtlSeconds);
    expect(lifetime).toBeLessThanOrEqual(900);
  });

  it('rejects wrong credentials with one indistinguishable answer', async () => {
    await signedInUser(app, 'alice@example.com');
    const http = httpClient(app);
    const unknown = await http
      .post('/v1/auth/sessions')
      .send({ email: 'nobody@example.com', password: TEST_PASSWORD })
      .expect(401);
    const wrong = await http
      .post('/v1/auth/sessions')
      .send({ email: 'alice@example.com', password: 'not the password' })
      .expect(401);
    const strip = (body: unknown) => ({
      ...(body as Record<string, unknown>),
      requestId: undefined,
    });
    expect(strip(unknown.body)).toEqual(strip(wrong.body));
    expect(unknown.body).toMatchObject({
      status: 401,
      code: 'INVALID_CREDENTIALS',
    });
    await http
      .post('/v1/auth/sessions')
      .send({ email: 'not-an-email', password: 'x' })
      .expect(422);
  });

  it('returns the current user for a valid access token only', async () => {
    const { user, tokens, headers } = await signedInUser(app);
    const http = httpClient(app);
    const me = await http.get('/v1/users/me').set(headers).expect(200);
    expect(me.body).toEqual({
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      roles: [],
    });

    const [header, payload] = tokens.accessToken.split('.');
    const forged = [
      undefined,
      'Bearer',
      'Bearer not-a-jwt',
      `Basic ${tokens.accessToken}`,
      `Bearer ${tokens.accessToken} extra`,
      // alg "none"
      `Bearer ${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${payload ?? ''}.`,
      // Signed with another key
      `Bearer ${sign(decode(header ?? ''), decode(payload ?? ''), 'b'.repeat(43))}`,
      // Right key, wrong audience
      `Bearer ${sign(decode(header ?? ''), { ...decode(payload ?? ''), aud: 'other' }, config.accessTokenSecret)}`,
    ];
    for (const authorization of forged) {
      const request = http.get('/v1/users/me');
      if (authorization !== undefined)
        request.set('Authorization', authorization);
      const response = await request.expect(401);
      expect(response.body).toMatchObject({ code: 'ACCESS_TOKEN_INVALID' });
    }

    clock.advance(config.accessTokenTtlSeconds + 1);
    await http.get('/v1/users/me').set(headers).expect(401);
  });

  it('lets one of 10 parallel HTTP refreshes win and supersedes the rest', async () => {
    const { tokens } = await signedInUser(app);
    const http = httpClient(app);
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        http
          .post('/v1/auth/sessions/refresh')
          .send({ refreshToken: tokens.refreshToken }),
      ),
    );
    expect(responses.filter((r) => r.status === 200)).toHaveLength(1);
    const losers = responses.filter((r) => r.status === 401);
    expect(losers).toHaveLength(9);
    for (const loser of losers) {
      expect(loser.headers['content-type']).toContain(
        'application/problem+json',
      );
      expect(loser.body).toMatchObject({
        type: defaultProblemType('REFRESH_TOKEN_SUPERSEDED'),
        title: 'Refresh token superseded',
        status: 401,
        code: 'REFRESH_TOKEN_SUPERSEDED',
        requestId: expect.any(String) as string,
      });
    }
  });

  it('signs out idempotently and invalidates the family', async () => {
    const { tokens } = await signedInUser(app);
    const http = httpClient(app);
    await http
      .post('/v1/auth/sessions/revoke')
      .send({ refreshToken: tokens.refreshToken })
      .expect(204);
    await http
      .post('/v1/auth/sessions/revoke')
      .send({ refreshToken: tokens.refreshToken })
      .expect(204);
    await http
      .post('/v1/auth/sessions/revoke')
      .send({ refreshToken: 'unknown' })
      .expect(204);
    await http.post('/v1/auth/sessions/revoke').send({}).expect(422);
    const refused = await http
      .post('/v1/auth/sessions/refresh')
      .send({ refreshToken: tokens.refreshToken })
      .expect(401);
    expect(refused.body).toMatchObject({ code: 'REFRESH_TOKEN_INVALID' });
  });

  it('changes the password and revokes every session', async () => {
    const { tokens, headers } = await signedInUser(app);
    const http = httpClient(app);
    const wrong = await http
      .post('/v1/auth/password')
      .set(headers)
      .send({ currentPassword: 'not it', newPassword: 'quiet harbor lantern' })
      .expect(401);
    expect(wrong.body).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await http
      .post('/v1/auth/password')
      .send({
        currentPassword: TEST_PASSWORD,
        newPassword: 'quiet harbor lantern',
      })
      .expect(401);
    await http
      .post('/v1/auth/password')
      .set(headers)
      .send({
        currentPassword: TEST_PASSWORD,
        newPassword: 'quiet harbor lantern',
      })
      .expect(204);
    await http
      .post('/v1/auth/sessions/refresh')
      .send({ refreshToken: tokens.refreshToken })
      .expect(401);
  });

  it('rate-limits sign-in per client with 429 and Retry-After', async () => {
    const http = httpClient(app);
    const attempts = [];
    for (let index = 0; index < 11; index++) {
      attempts.push(
        await http
          .post('/v1/auth/sessions')
          .send({ email: 'nobody@example.com', password: 'whatever' }),
      );
    }
    expect(attempts.slice(0, 10).every((r) => r.status === 401)).toBe(true);
    const limited = attempts[10];
    expect(limited?.status).toBe(429);
    expect(limited?.body).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    expect(Number(limited?.headers['retry-after'])).toBeGreaterThan(0);
    // Another client is not affected.
    await httpClient(app)
      .post('/v1/auth/sessions')
      .send({ email: 'nobody@example.com', password: 'whatever' })
      .expect(401);
  });
});
