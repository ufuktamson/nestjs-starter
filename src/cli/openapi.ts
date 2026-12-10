import 'reflect-metadata';

import { readFile, writeFile } from 'node:fs/promises';

import { NestFactory } from '@nestjs/core';

import { AppModule } from '../app.module.js';
import { enableVersioning } from '../core/http/configure-app.js';
import { incompleteOperations } from '../core/openapi/openapi.js';
import { createApiDocument } from '../openapi.js';

const FILE = 'openapi.json';

/**
 * `--write` regenerates openapi.json; `--check` fails when it is stale or when an operation lacks
 * an operationId, summary or responses. Runs in preview mode: no database or Redis is needed.
 */
async function main(mode: string | undefined): Promise<number> {
  const app = await NestFactory.create(AppModule, {
    preview: true,
    logger: false,
    abortOnError: false,
  });
  enableVersioning(app);
  const document = createApiDocument(app);
  await app.close();

  const incomplete = incompleteOperations(document);
  if (incomplete.length > 0) {
    process.stderr.write(
      `Incomplete operations:\n${incomplete.map((line) => `  ${line}`).join('\n')}\n`,
    );
    return 1;
  }
  const text = `${JSON.stringify(document, null, 2)}\n`;
  if (mode === '--write') {
    await writeFile(FILE, text);
    return 0;
  }
  const committed = await readFile(FILE, 'utf8').catch(() => '');
  if (committed !== text) {
    process.stderr.write(
      `${FILE} is out of date. Run npm run openapi:generate and commit the result.\n`,
    );
    return 1;
  }
  return 0;
}

process.exitCode = await main(process.argv[2]);
