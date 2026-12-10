import { applyDecorators } from '@nestjs/common';
import { ApiResponse, getSchemaPath } from '@nestjs/swagger';

import { ProblemDetailsDto } from './problem-details.dto.js';

/** Documents a Problem Details response with the codes a client may switch on. */
export function ApiProblem(
  status: number,
  description: string,
  codes: readonly string[],
): MethodDecorator & ClassDecorator {
  return applyDecorators(
    ApiResponse({
      status,
      description,
      content: {
        'application/problem+json': {
          schema: { $ref: getSchemaPath(ProblemDetailsDto) },
          examples: Object.fromEntries(
            codes.map((code) => [
              code,
              {
                value: {
                  type: 'about:blank',
                  title: description,
                  status,
                  code,
                },
              },
            ]),
          ),
        },
      },
    }),
  );
}
