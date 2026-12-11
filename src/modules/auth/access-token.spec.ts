import { createHmac } from 'node:crypto';

import { JwtService } from '@nestjs/jwt';
import { expect, it } from 'vitest';

import type { Clock } from '../../core/time/clock.js';
import { AccessTokenService } from './access-token.service.js';
import { loadAuthConfig } from './config.js';

const seconds = 1_800_000_000;
const clock: Clock = { now: () => new Date(seconds * 1000) };
const config = loadAuthConfig({ NODE_ENV: 'test' });
const tokens = new AccessTokenService(new JwtService(), clock, config);

// Sign malformed payloads without the issuer's claim validation.
function fixture(claims: Record<string, unknown>): string {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload = [
    encode({ alg: 'HS256', typ: 'JWT' }),
    encode({
      sub: 'user',
      roles: [],
      iss: config.issuer,
      aud: config.audience,
      ...claims,
    }),
  ].join('.');
  return `${payload}.${createHmac('sha256', config.accessTokenSecret).update(payload).digest('base64url')}`;
}

it('accepts the issued token and the maximum allowed lifetime', async () => {
  expect(
    await tokens.verify((await tokens.issue('user', ['reader'])).token),
  ).toEqual({ userId: 'user', roles: ['reader'] });
  expect(
    await tokens.verify(fixture({ iat: seconds, exp: seconds + 900 })),
  ).toEqual({ userId: 'user', roles: [] });
});

it.each([
  { exp: seconds + 60 },
  { iat: seconds },
  { iat: String(seconds), exp: seconds + 60 },
  { iat: seconds, exp: String(seconds + 60) },
  { iat: seconds - 0.5, exp: seconds + 60 },
  { iat: seconds, exp: seconds + 60.5 },
  { iat: seconds + 1, exp: seconds + 60 },
  { iat: seconds - 60, exp: seconds },
  { iat: seconds, exp: seconds + 901 },
])(
  'rejects missing, malformed, expired or overlong claims %#',
  async (claims) => {
    expect(await tokens.verify(fixture(claims))).toBeNull();
  },
);
