import { ValidationPipe, type ValidationError } from '@nestjs/common';

import { AppException, type FieldError } from './app-exception.js';

/** Flattens nested class-validator errors into `{ field, code, message }` entries. */
function toFieldErrors(errors: ValidationError[], parent = ''): FieldError[] {
  return errors.flatMap((error) => {
    const field =
      parent === '' ? error.property : `${parent}.${error.property}`;
    const own = Object.entries(error.constraints ?? {}).map(
      ([code, message]) => ({ field, code, message }),
    );
    return [...own, ...toFieldErrors(error.children ?? [], field)];
  });
}

/** Global pipe: strips nothing silently; unknown properties and invalid values answer 422. */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    forbidUnknownValues: true,
    transform: true,
    validationError: { target: false, value: false },
    exceptionFactory: (errors) =>
      new AppException(422, 'VALIDATION_ERROR', 'Validation failed', {
        detail: 'The request contains invalid fields.',
        errors: toFieldErrors(errors),
      }),
  });
}
