import { randomUUID } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import type { Principal } from '../../core/http/principal.js';
import { Clock } from '../../core/time/clock.js';
import { authConfig, type AuthConfig } from './config.js';

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

interface AccessTokenClaims {
  sub?: unknown;
  roles?: unknown;
  iat?: unknown;
  exp?: unknown;
}

/**
 * HS256 access tokens with the claims security.md allows: sub, roles, iat, exp, iss, aud, jti.
 * No personal data. Verification pins the algorithm, issuer and audience.
 */
@Injectable()
export class AccessTokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly clock: Clock,
    @Inject(authConfig.KEY) private readonly config: AuthConfig,
  ) {}

  async issue(
    userId: string,
    roles: readonly string[],
  ): Promise<{ token: string; expiresAt: Date }> {
    const issuedAt = Math.floor(this.clock.now().getTime() / 1000);
    const expiresAt = issuedAt + this.config.accessTokenTtlSeconds;
    const token = await this.jwt.signAsync(
      { roles: [...roles], iat: issuedAt, exp: expiresAt },
      {
        algorithm: 'HS256',
        secret: this.config.accessTokenSecret,
        subject: userId,
        issuer: this.config.issuer,
        audience: this.config.audience,
        jwtid: randomUUID(),
      },
    );
    return { token, expiresAt: new Date(expiresAt * 1000) };
  }

  /** The principal for a valid token, otherwise null. Never throws for bad input. */
  async verify(token: string): Promise<Principal | null> {
    try {
      const now = Math.floor(this.clock.now().getTime() / 1000);
      const claims = await this.jwt.verifyAsync<AccessTokenClaims>(token, {
        algorithms: ['HS256'],
        secret: this.config.accessTokenSecret,
        issuer: this.config.issuer,
        audience: this.config.audience,
        clockTimestamp: now,
      });
      const { sub, roles, iat, exp } = claims;
      if (
        typeof iat !== 'number' ||
        !Number.isSafeInteger(iat) ||
        iat > now ||
        typeof exp !== 'number' ||
        !Number.isSafeInteger(exp) ||
        exp <= now ||
        exp <= iat ||
        exp - iat > 900 ||
        typeof sub !== 'string' ||
        !isStringArray(roles)
      )
        return null;
      return { userId: sub, roles };
    } catch {
      return null;
    }
  }
}
