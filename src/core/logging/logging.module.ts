import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import type { Options } from 'pino-http';

import { coreConfig, type CoreConfig } from '../config/core.config.js';

export const REQUEST_ID_HEADER = 'x-request-id';
const WELL_FORMED_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

/** Central redaction (logging-and-error-handling.md): never log credentials or secrets. */
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  ...[
    'password',
    'currentPassword',
    'newPassword',
    'refreshToken',
    'accessToken',
    'token',
    'secret',
  ].flatMap((key) => [key, `*.${key}`, `*.*.${key}`]),
];

type WithId = IncomingMessage & { id?: string | number | object };

/**
 * Reuses a well-formed incoming `x-request-id`, otherwise generates one, and echoes it. Runs as
 * the first middleware, so that even body-parser errors carry the ID; pino-http reuses it.
 */
export function requestId(request: WithId, response: ServerResponse): string {
  if (typeof request.id === 'string') return request.id;
  const incoming = request.headers[REQUEST_ID_HEADER];
  const id =
    typeof incoming === 'string' && WELL_FORMED_REQUEST_ID.test(incoming)
      ? incoming
      : randomUUID();
  response.setHeader(REQUEST_ID_HEADER, id);
  request.id = id;
  return id;
}

function pinoHttpOptions(config: CoreConfig): Options {
  return {
    level: config.logLevel,
    genReqId: requestId,
    redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' },
    customProps: (request) => {
      const userId = (
        request as IncomingMessage & { principal?: { userId: string } }
      ).principal?.userId;
      return userId === undefined ? {} : { userId };
    },
    // Request and response bodies are never logged; only method, URL, status and timing.
    serializers: {
      req: (request: { id: unknown; method: unknown; url: unknown }) => ({
        id: request.id,
        method: request.method,
        url: request.url,
      }),
      res: (response: { statusCode: unknown }) => ({
        statusCode: response.statusCode,
      }),
    },
    ...(config.logFormat === 'pretty'
      ? { transport: { target: 'pino-pretty' } }
      : {}),
  };
}

@Module({
  imports: [
    LoggerModule.forRootAsync({
      inject: [coreConfig.KEY],
      useFactory: (config: CoreConfig) => ({
        pinoHttp: pinoHttpOptions(config),
      }),
    }),
  ],
})
export class LoggingModule {}
