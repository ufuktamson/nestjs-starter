import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';

import { PUBLIC_EXTENSION } from '../http/principal.js';
import { API_INFO } from './api-info.js';
import { documentedProblem } from './api-problem.decorator.js';
import { FieldErrorDto, ProblemDetailsDto } from './problem-details.dto.js';

export const THROTTLE_EXEMPT = 'x-throttle-exempt';

/** @public Used by modules' OpenAPI document transforms. */
export type Operation = Record<string, unknown> & {
  security?: Record<string, string[]>[];
};

/**
 * Every operation of the document, as mutable objects.
 * @public Used by modules' OpenAPI document transforms.
 */
export function operations(document: OpenAPIObject): Operation[] {
  return Object.values(document.paths).flatMap((item) =>
    Object.values(item as Record<string, unknown>).filter(
      (value): value is Operation =>
        typeof value === 'object' && value !== null && 'responses' in value,
    ),
  );
}

/** A module's change to the generated document, for example its security requirements. */
export type DocumentTransform = (
  document: OpenAPIObject,
  isPublic: (operation: Operation) => boolean,
) => void;

/**
 * Builds the OpenAPI 3.1 document from the application's decorators, applies the composition
 * root's transforms, then removes internal markers. Deterministic: no environment input.
 */
export function buildOpenApiDocument(
  app: INestApplication,
  transforms: readonly DocumentTransform[] = [],
): OpenAPIObject {
  const config = new DocumentBuilder()
    .setOpenAPIVersion('3.1.0')
    .setTitle(API_INFO.title)
    .setDescription(API_INFO.description)
    .setVersion(API_INFO.version)
    .build();
  const document = SwaggerModule.createDocument(app, config, {
    extraModels: [ProblemDetailsDto, FieldErrorDto],
    operationIdFactory: (_controller, method) => method,
  });
  const isPublic = (operation: Operation) =>
    operation[PUBLIC_EXTENSION] === true;
  for (const transform of transforms) transform(document, isPublic);
  for (const operation of operations(document)) {
    if (operation[THROTTLE_EXEMPT] !== true) {
      const responses = operation.responses as Record<
        string,
        Record<string, unknown>
      >;
      responses['429'] = {
        ...(responses['429'] ??
          documentedProblem(429, 'Rate limited', ['RATE_LIMITED'])),
        headers: {
          'Retry-After': {
            description: 'Seconds until the client can retry',
            schema: { type: 'integer' },
          },
        },
      };
    }
    Reflect.deleteProperty(operation, PUBLIC_EXTENSION);
    Reflect.deleteProperty(operation, THROTTLE_EXEMPT);
  }
  return document;
}

/**
 * Operations without an operationId, summary or documented responses (api-contracts.md).
 * Used by the OpenAPI check so that undocumented endpoints fail CI.
 */
export function incompleteOperations(document: OpenAPIObject): string[] {
  const problems: string[] = [];
  for (const [path, item] of Object.entries(document.paths)) {
    for (const [method, value] of Object.entries(
      item as Record<string, Operation>,
    )) {
      if (typeof value !== 'object' || !('responses' in value)) continue;
      const where = `${method.toUpperCase()} ${path}`;
      if (typeof value.operationId !== 'string')
        problems.push(`${where}: no operationId`);
      if (typeof value.summary !== 'string' || value.summary === '')
        problems.push(`${where}: no summary`);
      const responses = value.responses as Record<string, unknown>;
      if (Object.keys(responses).length === 0)
        problems.push(`${where}: no documented responses`);
    }
  }
  return problems;
}
