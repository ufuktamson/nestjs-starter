import { HttpException } from '@nestjs/common';

export interface FieldError {
  field: string;
  code: string;
  message: string;
}

export interface AppExceptionOptions {
  detail?: string;
  errors?: FieldError[];
  cause?: unknown;
}

/**
 * An expected error with a stable machine-readable `code` (logging-and-error-handling.md). The
 * Problem Details filter turns it into an `application/problem+json` response.
 */
export class AppException extends HttpException {
  readonly code: string;
  readonly title: string;
  readonly detail: string | undefined;
  readonly errors: FieldError[] | undefined;

  constructor(
    status: number,
    code: string,
    title: string,
    options: AppExceptionOptions = {},
  ) {
    super(
      title,
      status,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = 'AppException';
    this.code = code;
    this.title = title;
    this.detail = options.detail;
    this.errors = options.errors;
  }
}
