import { hash } from 'argon2';

import { ARGON2_OPTIONS } from '../../src/modules/users/password-hasher.js';
import type { SeedClient } from './client.js';

const DEMO_EMAIL = 'demo@example.com';

/**
 * Creates the demo account when SEED_USER_PASSWORD is set (12 characters or more). No password
 * is committed; an existing account is left unchanged.
 */
export async function seedUsers(
  prisma: SeedClient,
  password: string | undefined,
): Promise<string> {
  if (password === undefined || password === '')
    return 'users: skipped (SEED_USER_PASSWORD is not set)';
  if (password.length < 12 || password.length > 128) {
    throw new Error('SEED_USER_PASSWORD must be 12 to 128 characters');
  }
  const existing = await prisma.user.findUnique({
    where: { email: DEMO_EMAIL },
  });
  if (existing) return `users: ${DEMO_EMAIL} already exists`;
  await prisma.user.create({
    data: {
      email: DEMO_EMAIL,
      displayName: 'Demo User',
      passwordHash: await hash(password, ARGON2_OPTIONS),
    },
  });
  return `users: created ${DEMO_EMAIL}`;
}
