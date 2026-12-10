import type { INestApplication } from '@nestjs/common';
import type { OpenAPIObject } from '@nestjs/swagger';

import { buildOpenApiDocument } from './core/openapi/openapi.js';
import { applyBearerAuth } from './modules/auth/index.js'; // @module auth

/** The API's OpenAPI document, including each module's contribution. */
export function createApiDocument(app: INestApplication): OpenAPIObject {
  return buildOpenApiDocument(app, [
    applyBearerAuth, // @module auth
  ]);
}
