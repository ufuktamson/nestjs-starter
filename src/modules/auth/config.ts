import { randomBytes } from 'node:crypto';

import { registerAs } from '@nestjs/config';
import {
  IsInt,
  IsString,
  Matches,
  Max,
  Min,
  Validate,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';

import {
  ConfigValidationError,
  integer,
  isBase64UrlSecret,
  optional,
  validateConfig,
} from '../../core/config/parse-env.js';

const MIN_SECRET_BYTES = 32;

@ValidatorConstraint({ name: 'jwtSecret' })
class JwtSecret implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return (
      typeof value === 'string' && isBase64UrlSecret(value, MIN_SECRET_BYTES)
    );
  }
  defaultMessage(): string {
    return `JWT_ACCESS_SECRET must be canonical unpadded base64url decoding to at least ${MIN_SECRET_BYTES} bytes (256 bits)`;
  }
}

class AuthEnv {
  @Validate(JwtSecret) accessTokenSecret!: string;
  @IsString()
  @Matches(/^\S{1,100}$/, {
    message: 'JWT_ISSUER must be 1-100 characters without spaces',
  })
  issuer!: string;
  @IsString()
  @Matches(/^\S{1,100}$/, {
    message: 'JWT_AUDIENCE must be 1-100 characters without spaces',
  })
  audience!: string;
  @IsInt()
  @Min(60)
  @Max(900, {
    message: 'ACCESS_TOKEN_TTL_SECONDS must be at most 900 (15 minutes)',
  })
  accessTokenTtlSeconds!: number;
  @IsInt() @Min(3600) @Max(31_536_000) refreshTokenTtlSeconds!: number;
  @IsInt() @Min(300) refreshTokenIdleSeconds!: number;
  @IsInt() @Min(0) @Max(60) reuseGraceSeconds!: number;
}

export type AuthConfig = AuthEnv;

/** Production requires a real secret; development and tests get a random per-process key. */
export function loadAuthConfig(env: NodeJS.ProcessEnv): AuthConfig {
  const isProduction = optional(env.NODE_ENV) === 'production';
  const secret = optional(env.JWT_ACCESS_SECRET);
  if (secret === undefined && isProduction) {
    throw new ConfigValidationError('auth', [
      'accessTokenSecret: JWT_ACCESS_SECRET is required in production',
    ]);
  }
  const config = validateConfig('auth', AuthEnv, {
    accessTokenSecret:
      secret ?? randomBytes(MIN_SECRET_BYTES).toString('base64url'),
    issuer: optional(env.JWT_ISSUER) ?? 'nestjs-starter',
    audience: optional(env.JWT_AUDIENCE) ?? 'nestjs-starter',
    accessTokenTtlSeconds: integer(env.ACCESS_TOKEN_TTL_SECONDS, 900),
    refreshTokenTtlSeconds: integer(
      env.REFRESH_TOKEN_TTL_SECONDS,
      30 * 24 * 60 * 60,
    ),
    refreshTokenIdleSeconds: integer(
      env.REFRESH_TOKEN_IDLE_SECONDS,
      7 * 24 * 60 * 60,
    ),
    reuseGraceSeconds: integer(env.REFRESH_REUSE_GRACE_SECONDS, 10),
  });
  if (config.refreshTokenIdleSeconds > config.refreshTokenTtlSeconds) {
    throw new ConfigValidationError('auth', [
      'refreshTokenIdleSeconds: REFRESH_TOKEN_IDLE_SECONDS must not exceed REFRESH_TOKEN_TTL_SECONDS',
    ]);
  }
  return config;
}

export const authConfig = registerAs('auth', (): AuthConfig =>
  loadAuthConfig(process.env),
);
