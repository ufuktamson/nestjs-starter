import {
  Catch,
  HttpException,
  Inject,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { coreConfig, type CoreConfig } from '../config/core.config.js';
import { AppException, type FieldError } from './app-exception.js';

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  code: string;
  requestId?: string;
  errors?: FieldError[];
}

const DEFAULTS: Record<number, { code: string; title: string }> = {
  400: { code: 'BAD_REQUEST', title: 'Bad request' },
  401: { code: 'UNAUTHENTICATED', title: 'Authentication required' },
  403: { code: 'FORBIDDEN', title: 'Forbidden' },
  404: { code: 'NOT_FOUND', title: 'Not found' },
  405: { code: 'METHOD_NOT_ALLOWED', title: 'Method not allowed' },
  409: { code: 'CONFLICT', title: 'Conflict' },
  413: { code: 'PAYLOAD_TOO_LARGE', title: 'Payload too large' },
  415: { code: 'UNSUPPORTED_MEDIA_TYPE', title: 'Unsupported media type' },
  422: { code: 'VALIDATION_ERROR', title: 'Validation failed' },
  429: { code: 'RATE_LIMITED', title: 'Too many requests' },
  503: { code: 'SERVICE_UNAVAILABLE', title: 'Service unavailable' },
};

const INTERNAL = { code: 'INTERNAL_ERROR', title: 'Internal server error' };

/**
 * The Express adapter wraps body-parser errors in an HttpException whose cause carries the
 * body-parser type; invalid JSON gets a helpful, non-sensitive detail.
 */
function isJsonParseFailure(cause: unknown): boolean {
  return (
    typeof cause === 'object' &&
    cause !== null &&
    (cause as { type?: unknown }).type === 'entity.parse.failed'
  );
}

/** `VALIDATION_ERROR` → `validation-error`, appended to the configured problem type base URL. */
function problemType(baseUrl: string | undefined, code: string): string {
  return baseUrl === undefined
    ? 'about:blank'
    : `${baseUrl}/${code.toLowerCase().replaceAll('_', '-')}`;
}

/**
 * The single error boundary of the HTTP API: every error becomes RFC 9457 Problem Details with a
 * stable `code` and the request ID. 5xx responses never carry internal messages in production.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger('ProblemDetails');

  constructor(@Inject(coreConfig.KEY) private readonly config: CoreConfig) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const request = context.getRequest<Request>();
    const response = context.getResponse<Response>();
    const problem = this.reduceForProduction(this.toProblem(exception));

    if (problem.status >= 500) {
      this.logger.error(
        { err: exception, code: problem.code },
        'request failed',
      );
    }
    if (response.headersSent) return;

    const requestId = typeof request.id === 'string' ? request.id : undefined;
    const body: ProblemDetails = {
      type: problemType(this.config.problemTypeBaseUrl, problem.code),
      title: problem.title,
      status: problem.status,
      ...(problem.detail === undefined ? {} : { detail: problem.detail }),
      ...(this.hidesInternals(problem.status)
        ? {}
        : {
            instance: request.originalUrl.split('?')[0] ?? request.originalUrl,
          }),
      code: problem.code,
      ...(requestId === undefined ? {} : { requestId }),
      ...(problem.errors === undefined ? {} : { errors: problem.errors }),
    };
    response.status(problem.status).type('application/problem+json').json(body);
  }

  private toProblem(
    exception: unknown,
  ): Omit<ProblemDetails, 'type' | 'instance' | 'requestId'> {
    if (exception instanceof AppException) {
      return {
        status: exception.getStatus(),
        code: exception.code,
        title: exception.title,
        ...(exception.detail === undefined ? {} : { detail: exception.detail }),
        ...(exception.errors === undefined ? {} : { errors: exception.errors }),
      };
    }
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      if (status >= 500) return this.serverError(status, exception);
      const known = DEFAULTS[status] ?? {
        code: 'HTTP_ERROR',
        title: 'Request failed',
      };
      return isJsonParseFailure(exception.cause)
        ? { status, ...known, detail: 'The request body is not valid JSON.' }
        : { status, ...known };
    }
    return this.serverError(500, exception);
  }

  private serverError(status: number, exception: unknown) {
    const known = status === 500 ? INTERNAL : (DEFAULTS[status] ?? INTERNAL);
    const detail = exception instanceof Error ? exception.message : undefined;
    return { status, ...known, ...(detail === undefined ? {} : { detail }) };
  }

  private hidesInternals(status: number): boolean {
    return this.config.isProduction && status >= 500;
  }

  /**
   * Production 5xx bodies carry only type, title, status, `INTERNAL_ERROR` and the request ID
   * (logging-and-error-handling.md); probes and clients rely on the status code.
   */
  private reduceForProduction(
    problem: Omit<ProblemDetails, 'type' | 'instance' | 'requestId'>,
  ) {
    if (!this.hidesInternals(problem.status)) return problem;
    return {
      status: problem.status,
      title: problem.title,
      code: INTERNAL.code,
    };
  }
}
