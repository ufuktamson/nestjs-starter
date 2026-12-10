import { randomUUID } from 'node:crypto';

import type { NestExpressApplication } from '@nestjs/platform-express';

import { SessionsService } from '../../src/modules/auth/index.js';
import { UsersService } from '../../src/modules/users/index.js';

export const TEST_PASSWORD = 'violet anchor maple orbit';

/** Creates an account through the services (no HTTP rate limits) and signs it in. */
export async function signedInUser(
  app: NestExpressApplication,
  email = `user-${randomUUID()}@example.com`,
) {
  const user = await app.get(UsersService).register({
    email,
    password: TEST_PASSWORD,
    displayName: 'Test user',
  });
  const tokens = await app.get(SessionsService).signIn(email, TEST_PASSWORD);
  return {
    user,
    tokens,
    headers: { Authorization: `Bearer ${tokens.accessToken}` },
  };
}

export async function signedInHeaders(
  app: NestExpressApplication,
): Promise<Record<string, string>> {
  return (await signedInUser(app)).headers;
}
