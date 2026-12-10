import type { NestExpressApplication } from '@nestjs/platform-express';

import { signedInHeaders } from './auth.js'; // @module auth

type HeaderSource = (
  app: NestExpressApplication,
) => Promise<Record<string, string>>;

/** What a request needs to reach protected routes in this profile (nothing without auth). */
const sources: HeaderSource[] = [
  signedInHeaders, // @module auth
];

export async function requestHeaders(
  app: NestExpressApplication,
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  for (const source of sources) Object.assign(headers, await source(app));
  return headers;
}
