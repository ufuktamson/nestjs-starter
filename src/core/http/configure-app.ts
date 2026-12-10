import { VersioningType, type INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';

import { coreConfig, type CoreConfig } from '../config/core.config.js';
import { REQUEST_ID_HEADER, requestId } from '../logging/logging.module.js';

/** URI versioning (`/v1/...`); health endpoints are version neutral. */
export function enableVersioning(app: INestApplication): void {
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
}

/**
 * Applies the HTTP pipeline that needs the application instance. Used by `main.ts` and by
 * end-to-end tests, so that tests exercise the same pipeline as production.
 */
export function configureApp(
  app: NestExpressApplication,
  document?: () => OpenAPIObject,
): CoreConfig {
  const config = app.get<CoreConfig>(coreConfig.KEY);
  app.useLogger(app.get(Logger));
  app.use(
    (
      request: Parameters<typeof requestId>[0],
      response: Parameters<typeof requestId>[1],
      next: () => void,
    ) => {
      requestId(request, response);
      next();
    },
  );
  app.set('trust proxy', config.trustProxy);
  app.useBodyParser('json', { limit: config.bodyLimit });
  app.use(helmet());
  if (config.corsOrigins.length > 0) {
    app.enableCors({
      origin: config.corsOrigins,
      credentials: false,
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
      exposedHeaders: [REQUEST_ID_HEADER, 'Location', 'Retry-After'],
      maxAge: 600,
    });
  }
  enableVersioning(app);
  app.enableShutdownHooks();
  if (config.swaggerEnabled && document) {
    SwaggerModule.setup('docs', app, document(), {
      jsonDocumentUrl: 'docs/openapi.json',
    });
  }
  return config;
}
