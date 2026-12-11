import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * The generated openapi.json must stay compatible with the reference auth API that the mobile and
 * web starters implement (api-contracts.md#reference-auth-api). The reference is vendored
 * unchanged in contracts/; see contracts/README.md for its source and checksum.
 */
type Schema = Record<string, unknown> & {
  $ref?: string;
  type?: string;
  format?: string;
  const?: unknown;
  enum?: unknown[];
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: string[];
  minLength?: number;
  maxLength?: number;
};
interface Media {
  schema?: Schema;
  examples?: Record<string, { value: { code?: string } }>;
}
interface Operation {
  operationId?: string;
  tags?: string[];
  security?: Record<string, string[]>[];
  requestBody?: { required?: boolean; content: Record<string, Media> };
  responses: Record<string, { content?: Record<string, Media> }>;
}
interface Document {
  paths: Record<string, Record<string, Operation>>;
  components: {
    schemas: Record<string, Schema>;
    securitySchemes?: Record<string, unknown>;
  };
}

const load = (file: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8'),
  ) as Document;
const reference = load('contracts/reference-auth-api.json');
const generated = load('openapi.json');

const resolve = (document: Document, schema: Schema | undefined): Schema => {
  if (schema?.$ref === undefined) return schema ?? {};
  const name = schema.$ref.replace('#/components/schemas/', '');
  return document.components.schemas[name] ?? {};
};

/** A single value a property must have: `const` in the reference, a one-value enum here. */
const fixedValue = (schema: Schema) =>
  schema.const ?? (schema.enum?.length === 1 ? schema.enum[0] : undefined);

/**
 * Request length constraints must match the reference, with the documented operational bound
 * on opaque refresh tokens. Response shapes must preserve what clients consume.
 */
function shapeDifferences(
  where: string,
  expected: Schema,
  actual: Schema,
  mode: 'request' | 'response',
): string[] {
  const problems: string[] = [];
  const expectedProperties = expected.properties ?? {};
  const actualProperties = actual.properties ?? {};
  const names = (value: object) => Object.keys(value).sort().join(',');
  if (names(expectedProperties) !== names(actualProperties)) {
    problems.push(
      `${where}: properties ${names(actualProperties)} ≠ ${names(expectedProperties)}`,
    );
  }
  const required = (schema: Schema) => [...(schema.required ?? [])].sort();
  if (
    mode === 'request' &&
    required(expected).join() !== required(actual).join()
  ) {
    problems.push(
      `${where}: required ${required(actual).join()} ≠ ${required(expected).join()}`,
    );
  }
  if (mode === 'response') {
    for (const name of required(expected)) {
      if (!required(actual).includes(name))
        problems.push(`${where}.${name}: not required`);
    }
  }
  for (const [name, property] of Object.entries(expectedProperties)) {
    const other = actualProperties[name];
    if (other === undefined) continue;
    const path = `${where}.${name}`;
    if (property.type !== other.type)
      problems.push(`${path}: type ${String(other.type)}`);
    if (property.format !== other.format)
      problems.push(`${path}: format ${String(other.format)}`);
    if (fixedValue(property) !== fixedValue(other))
      problems.push(`${path}: fixed value`);
    if (property.items?.type !== other.items?.type)
      problems.push(`${path}: item type`);
    if (mode === 'request') {
      if ((other.minLength ?? 0) !== (property.minLength ?? 0))
        problems.push(`${path}: minLength differs from the reference`);
      // Refresh tokens are issued by the server (43 characters). Keep the existing defensive cap.
      const expectedMax = name === 'refreshToken' ? 512 : property.maxLength;
      if (other.maxLength !== expectedMax)
        problems.push(
          `${path}: maxLength differs from the expected constraint`,
        );
    }
  }
  return problems;
}

const referenceOperations = Object.entries(reference.paths).flatMap(
  ([path, item]) =>
    Object.entries(item).map(([method, operation]) => ({
      path,
      method,
      operation,
    })),
);

describe('reference auth API compatibility', () => {
  it.each(referenceOperations)(
    '$method $path',
    ({ path, method, operation }) => {
      const actual = generated.paths[path]?.[method];
      expect(actual, `${method} ${path} is missing`).toBeDefined();
      if (actual === undefined) return;
      const problems: string[] = [];

      if (actual.operationId !== operation.operationId)
        problems.push('operationId');
      if (JSON.stringify(actual.tags) !== JSON.stringify(operation.tags))
        problems.push('tags');
      if (
        JSON.stringify(actual.security) !== JSON.stringify(operation.security)
      )
        problems.push(`security ${JSON.stringify(actual.security)}`);

      const expectedBody =
        operation.requestBody?.content['application/json']?.schema;
      if (expectedBody !== undefined) {
        if (actual.requestBody?.required !== true)
          problems.push('request body not required');
        problems.push(
          ...shapeDifferences(
            'request',
            resolve(reference, expectedBody),
            resolve(
              generated,
              actual.requestBody?.content['application/json']?.schema,
            ),
            'request',
          ),
        );
      }

      for (const [status, response] of Object.entries(operation.responses)) {
        const other = actual.responses[status];
        if (other === undefined) {
          problems.push(`response ${status} missing`);
          continue;
        }
        const json = response.content?.['application/json']?.schema;
        if (json !== undefined) {
          problems.push(
            ...shapeDifferences(
              `response ${status}`,
              resolve(reference, json),
              resolve(generated, other.content?.['application/json']?.schema),
              'response',
            ),
          );
        }
        const problemMedia = response.content?.['application/problem+json'];
        if (problemMedia !== undefined) {
          const actualMedia = other.content?.['application/problem+json'];
          if (
            resolve(generated, actualMedia?.schema) !==
            generated.components.schemas.ProblemDetailsDto
          )
            problems.push(`response ${status}: not Problem Details`);
          for (const code of Object.keys(problemMedia.examples ?? {})) {
            if (actualMedia?.examples?.[code]?.value.code !== code)
              problems.push(`response ${status}: code ${code} not documented`);
          }
        }
      }
      expect(problems).toEqual([]);
    },
  );

  it('documents disabled registration and the new-password constraint', () => {
    const disabled = generated.paths['/v1/users']?.post?.responses['404'];
    expect(
      disabled?.content?.['application/problem+json']?.examples?.NOT_FOUND
        ?.value.code,
    ).toBe('NOT_FOUND');
    const body =
      generated.paths['/v1/auth/password']?.post?.requestBody?.content[
        'application/json'
      ]?.schema;
    expect(resolve(generated, body).properties?.newPassword).toMatchObject({
      minLength: 12,
      maxLength: 128,
    });
  });

  it('describes Problem Details and bearer authentication like the reference', () => {
    expect(
      shapeDifferences(
        'ProblemDetails',
        reference.components.schemas.ProblemDetails ?? {},
        generated.components.schemas.ProblemDetailsDto ?? {},
        'response',
      ),
    ).toEqual([]);
    expect(generated.components.securitySchemes?.bearerAuth).toEqual(
      reference.components.securitySchemes?.bearerAuth,
    );
  });
});
