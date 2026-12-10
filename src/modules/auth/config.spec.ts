import { describe, expect, it } from 'vitest';

import { loadAuthConfig } from './config.js';

const SECRET = Buffer.alloc(32, 1).toString('base64url');

describe('loadAuthConfig', () => {
  it('uses the contract defaults', () => {
    expect(loadAuthConfig({ JWT_ACCESS_SECRET: SECRET })).toEqual({
      accessTokenSecret: SECRET,
      issuer: 'nestjs-starter',
      audience: 'nestjs-starter',
      accessTokenTtlSeconds: 900,
      refreshTokenTtlSeconds: 30 * 24 * 60 * 60,
      refreshTokenIdleSeconds: 7 * 24 * 60 * 60,
      reuseGraceSeconds: 10,
    });
  });

  it('requires a secret in production and generates one per process otherwise', () => {
    expect(() => loadAuthConfig({ NODE_ENV: 'production' })).toThrow(
      /JWT_ACCESS_SECRET is required in production/,
    );
    const first = loadAuthConfig({}).accessTokenSecret;
    expect(Buffer.from(first, 'base64url')).toHaveLength(32);
    expect(loadAuthConfig({}).accessTokenSecret).not.toBe(first);
  });

  it('rejects weak secrets, long access tokens and inconsistent lifetimes', () => {
    expect(() => loadAuthConfig({ JWT_ACCESS_SECRET: 'short-secret' })).toThrow(
      /256 bits/,
    );
    expect(() =>
      loadAuthConfig({
        JWT_ACCESS_SECRET: SECRET,
        ACCESS_TOKEN_TTL_SECONDS: '901',
      }),
    ).toThrow(/at most 900/);
    expect(() =>
      loadAuthConfig({
        JWT_ACCESS_SECRET: SECRET,
        REFRESH_TOKEN_TTL_SECONDS: '86400',
        REFRESH_TOKEN_IDLE_SECONDS: '172800',
      }),
    ).toThrow(/must not exceed REFRESH_TOKEN_TTL_SECONDS/);
    expect(() =>
      loadAuthConfig({
        JWT_ACCESS_SECRET: SECRET,
        REFRESH_REUSE_GRACE_SECONDS: '61',
      }),
    ).toThrow(/reuseGraceSeconds/);
  });
});
