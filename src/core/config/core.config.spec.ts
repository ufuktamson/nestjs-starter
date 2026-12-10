import { describe, expect, it } from 'vitest';

import { PROBLEM_TYPE_BASE_URL } from '../openapi/api-info.js';
import { loadCoreConfig } from './core.config.js';
import { ConfigValidationError, isBase64UrlSecret } from './parse-env.js';

const DATABASE_URL = 'postgresql://app:secret@localhost:5432/app';

const problemsOf = (env: NodeJS.ProcessEnv): string[] => {
  try {
    loadCoreConfig({ DATABASE_URL, ...env });
  } catch (error) {
    if (error instanceof ConfigValidationError) return error.problems;
    throw error;
  }
  return [];
};

describe('loadCoreConfig', () => {
  it('applies safe defaults', () => {
    expect(loadCoreConfig({ DATABASE_URL })).toMatchObject({
      nodeEnv: 'development',
      isProduction: false,
      host: '127.0.0.1',
      port: 3000,
      logLevel: 'info',
      logFormat: 'json',
      corsOrigins: [],
      trustProxy: false,
      bodyLimit: '100kb',
      swaggerEnabled: true,
      problemTypeBaseUrl: PROBLEM_TYPE_BASE_URL,
      throttleLimit: 100,
      throttleTtlSeconds: 60,
    });
  });

  it('turns Swagger off in production unless enabled explicitly', () => {
    const production = { NODE_ENV: 'production' };
    expect(loadCoreConfig({ DATABASE_URL, ...production }).swaggerEnabled).toBe(
      false,
    );
    expect(
      loadCoreConfig({ DATABASE_URL, ...production, SWAGGER_ENABLED: 'true' })
        .swaggerEnabled,
    ).toBe(true);
  });

  it('refuses pretty logs in production', () => {
    expect(
      problemsOf({ NODE_ENV: 'production', LOG_FORMAT: 'pretty' }),
    ).toEqual(['logFormat: LOG_FORMAT=pretty is not allowed in production']);
  });

  it('reports every invalid variable at once', () => {
    const problems = problemsOf({
      DATABASE_URL: 'mysql://nope',
      PORT: '3000.5',
      LOG_LEVEL: 'verbose',
      BODY_LIMIT: 'huge',
      SWAGGER_ENABLED: 'yes',
      THROTTLE_LIMIT: '0',
    });
    expect(problems.map((problem) => problem.split(':')[0]).sort()).toEqual([
      'bodyLimit',
      'databaseUrl',
      'logLevel',
      'port',
      'swaggerEnabled',
      'throttleLimit',
    ]);
  });

  it('accepts only exact origins for CORS', () => {
    expect(
      loadCoreConfig({
        DATABASE_URL,
        CORS_ORIGINS: 'https://app.example.com, http://localhost:3001',
      }).corsOrigins,
    ).toEqual(['https://app.example.com', 'http://localhost:3001']);
    for (const value of [
      '*',
      'https://app.example.com/',
      'https://app.example.com/path',
      'ftp://files.example.com',
      'app.example.com',
    ]) {
      expect(problemsOf({ CORS_ORIGINS: value })).toHaveLength(1);
    }
  });

  it('accepts hop counts and proxy lists for TRUST_PROXY, never "true"', () => {
    expect(loadCoreConfig({ DATABASE_URL, TRUST_PROXY: '2' }).trustProxy).toBe(
      2,
    );
    expect(
      loadCoreConfig({
        DATABASE_URL,
        TRUST_PROXY: 'loopback, 10.0.0.0/8, fd00::/8',
      }).trustProxy,
    ).toEqual(['loopback', '10.0.0.0/8', 'fd00::/8']);
    for (const value of ['true', '0', '11', 'proxy.example.com']) {
      expect(problemsOf({ TRUST_PROXY: value })).toHaveLength(1);
    }
  });

  it('validates the problem type base URL', () => {
    expect(
      loadCoreConfig({
        DATABASE_URL,
        PROBLEM_TYPE_BASE_URL: 'https://errors.example.com/problems',
      }).problemTypeBaseUrl,
    ).toBe('https://errors.example.com/problems');
    expect(
      problemsOf({ PROBLEM_TYPE_BASE_URL: 'https://errors.example.com/' }),
    ).toHaveLength(1);
  });

  it('names the scope and problems in the error message', () => {
    expect(() => loadCoreConfig({})).toThrow(
      /Invalid core configuration[\s\S]*DATABASE_URL/,
    );
  });
});

describe('isBase64UrlSecret', () => {
  it('requires canonical unpadded base64url of enough bytes', () => {
    const secret = Buffer.alloc(32, 7).toString('base64url');
    expect(isBase64UrlSecret(secret, 32)).toBe(true);
    expect(isBase64UrlSecret(secret.slice(0, -2), 32)).toBe(false);
    expect(isBase64UrlSecret(`${secret}=`, 32)).toBe(false);
    expect(isBase64UrlSecret(secret.replace(/./, '+'), 32)).toBe(false);
  });
});
