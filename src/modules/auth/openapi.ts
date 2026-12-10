import { getSchemaPath } from '@nestjs/swagger';

import { ProblemDetailsDto } from '../../core/openapi/problem-details.dto.js';
import type { DocumentTransform } from '../../core/openapi/openapi.js';
import { operations } from '../../core/openapi/openapi.js';

const UNAUTHENTICATED = {
  description: 'Missing, invalid or expired access token',
  content: {
    'application/problem+json': {
      schema: { $ref: getSchemaPath(ProblemDetailsDto) },
      examples: {
        ACCESS_TOKEN_INVALID: {
          value: {
            type: 'about:blank',
            title: 'Invalid access token',
            status: 401,
            code: 'ACCESS_TOKEN_INVALID',
          },
        },
      },
    },
  },
};

/**
 * Bearer authentication: every operation not marked `@Public()` requires it (deny by default) and
 * documents the guard's 401 unless the operation documents its own.
 */
export const applyBearerAuth: DocumentTransform = (document, isPublic) => {
  document.components = {
    ...document.components,
    securitySchemes: {
      ...document.components?.securitySchemes,
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
  };
  for (const operation of operations(document)) {
    if (isPublic(operation)) {
      operation.security = [];
      continue;
    }
    operation.security = [{ bearerAuth: [] }];
    const responses = operation.responses as Record<string, unknown>;
    responses['401'] ??= UNAUTHENTICATED;
  }
};
