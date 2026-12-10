import { registerAs } from '@nestjs/config';
import {
  ArrayUnique,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  Validate,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';

import {
  boolean,
  ConfigValidationError,
  integer,
  list,
  optional,
  validateConfig,
} from './parse-env.js';
import { PROBLEM_TYPE_BASE_URL } from '../openapi/api-info.js';

const NODE_ENVS = ['development', 'test', 'production'] as const;
const LOG_LEVELS = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
] as const;

const TRUST_PROXY_KEYWORDS = ['loopback', 'linklocal', 'uniquelocal'];
const IP_OR_CIDR = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]+)(?:\/\d{1,3})?$/i;

@ValidatorConstraint({ name: 'origin' })
class OriginList implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return (
      Array.isArray(value) &&
      value.every((entry) => typeof entry === 'string' && isOrigin(entry))
    );
  }
  defaultMessage(): string {
    return 'CORS_ORIGINS must be a comma-separated list of http(s) origins without paths; "*" is not allowed';
  }
}

@ValidatorConstraint({ name: 'trustProxy' })
class TrustProxy implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (value === false) return true;
    if (typeof value === 'number')
      return Number.isInteger(value) && value >= 1 && value <= 10;
    return (
      Array.isArray(value) &&
      value.length > 0 &&
      value.every(
        (entry) =>
          typeof entry === 'string' &&
          (TRUST_PROXY_KEYWORDS.includes(entry) || IP_OR_CIDR.test(entry)),
      )
    );
  }
  defaultMessage(): string {
    return 'TRUST_PROXY must be "false", a hop count from 1 to 10, or a list of proxy addresses, subnets or loopback/linklocal/uniquelocal; "true" is not allowed';
  }
}

function isOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.origin === value
    );
  } catch {
    return false;
  }
}

class CoreEnv {
  @IsIn(NODE_ENVS) nodeEnv!: (typeof NODE_ENVS)[number];
  @IsString()
  @Matches(/^[A-Za-z0-9.:-]+$/, {
    message: 'HOST must be an IP address or host name',
  })
  host!: string;
  @IsInt({ message: 'PORT must be an integer' })
  @Min(0)
  @Max(65535)
  port!: number;
  @IsIn(LOG_LEVELS, {
    message: `LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}`,
  })
  logLevel!: (typeof LOG_LEVELS)[number];
  @IsIn(['json', 'pretty'], {
    message: 'LOG_FORMAT must be json or pretty (pretty is development only)',
  })
  logFormat!: 'json' | 'pretty';
  @Matches(/^postgres(?:ql)?:\/\/\S+$/, {
    message: 'DATABASE_URL must be a postgresql:// connection string',
  })
  databaseUrl!: string;
  @ArrayUnique() @Validate(OriginList) corsOrigins!: string[];
  @Validate(TrustProxy) trustProxy!: false | number | string[];
  @Matches(/^\d{1,6}(?:b|kb|mb)$/, {
    message: 'BODY_LIMIT must look like 100kb or 1mb',
  })
  bodyLimit!: string;
  @IsBoolean({ message: 'SWAGGER_ENABLED must be true or false' })
  swaggerEnabled!: boolean;
  @IsOptional()
  @Matches(/^https?:\/\/[^\s?#]+[^/\s?#]$/, {
    message:
      'PROBLEM_TYPE_BASE_URL must be an http(s) URL without a trailing slash, query or fragment',
  })
  problemTypeBaseUrl?: string | undefined;
  @IsInt() @Min(1) @Max(100_000) throttleLimit!: number;
  @IsInt() @Min(1) @Max(86_400) throttleTtlSeconds!: number;
}

export type CoreConfig = Omit<CoreEnv, 'problemTypeBaseUrl'> & {
  isProduction: boolean;
  problemTypeBaseUrl: string | undefined;
};

/** Reads and validates the core environment. Production refuses development conveniences. */
export function loadCoreConfig(env: NodeJS.ProcessEnv): CoreConfig {
  const nodeEnv = optional(env.NODE_ENV) ?? 'development';
  const isProduction = nodeEnv === 'production';
  const trustProxy = optional(env.TRUST_PROXY) ?? 'false';
  const values = {
    nodeEnv: nodeEnv as CoreEnv['nodeEnv'],
    host: optional(env.HOST) ?? '127.0.0.1',
    port: integer(env.PORT, 3000),
    logLevel: (optional(env.LOG_LEVEL) ?? 'info') as CoreEnv['logLevel'],
    logFormat: (optional(env.LOG_FORMAT) ?? 'json') as CoreEnv['logFormat'],
    databaseUrl: optional(env.DATABASE_URL) ?? '',
    corsOrigins: list(env.CORS_ORIGINS),
    trustProxy:
      trustProxy === 'false'
        ? false
        : /^\d+$/.test(trustProxy)
          ? Number(trustProxy)
          : list(trustProxy),
    bodyLimit: optional(env.BODY_LIMIT) ?? '100kb',
    swaggerEnabled: boolean(env.SWAGGER_ENABLED, !isProduction) as boolean,
    problemTypeBaseUrl:
      optional(env.PROBLEM_TYPE_BASE_URL) ?? PROBLEM_TYPE_BASE_URL,
    throttleLimit: integer(env.THROTTLE_LIMIT, 100),
    throttleTtlSeconds: integer(env.THROTTLE_TTL_SECONDS, 60),
  } satisfies Partial<CoreEnv>;
  const config = validateConfig('core', CoreEnv, values);
  if (isProduction && config.logFormat === 'pretty') {
    throw new ConfigValidationError('core', [
      'logFormat: LOG_FORMAT=pretty is not allowed in production',
    ]);
  }
  return Object.assign(config, {
    isProduction,
    problemTypeBaseUrl: config.problemTypeBaseUrl,
  });
}

export const coreConfig = registerAs('core', (): CoreConfig =>
  loadCoreConfig(process.env),
);
