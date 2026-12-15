// Run alongside npm run dev. Credentials and response data stay in memory.
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { PrismaPg } from '@prisma/adapter-pg';
import { hash } from 'argon2';
import { localServices } from './setup-env.mjs';

async function run() {
  const text = readFileSync('.env', 'utf8');
  const { DATABASE_URL, PORT } = parseEnv(text);
  if (!localServices(text) || !/^\d+$/.test(PORT ?? ''))
    throw new Error('Local development only');
  const origin = 'http://127.0.0.1:' + Number(PORT);
  const request = (path, options = {}) =>
    fetch(origin + path, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
  if (!(await request('/health/ready')).ok)
    throw new Error('API is unavailable');
  const { PrismaClient } =
    await import('../dist/src/generated/prisma/client.js');
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: DATABASE_URL }),
  });
  const email = 'admin-' + randomUUID() + '@example.com';
  const password = randomBytes(32).toString('hex');
  try {
    const user = await db.user.create({
      data: {
        email,
        displayName: 'Temporary administrator',
        passwordHash: await hash(password),
        roles: { create: { role: 'admin' } },
      },
    });
    try {
      const login = await request('/v1/auth/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!login.ok) throw new Error('Sign-in failed');
      const { accessToken } = await login.json();
      const result = await request('/v1/admin/users', {
        headers: { authorization: 'Bearer ' + accessToken },
      });
      if (result.status !== 200) throw new Error('Admin request failed');
      console.log(
        'Temporary administrator signed in. GET /v1/admin/users returned 200.',
      );
    } finally {
      await db.user.delete({ where: { id: user.id } });
      console.log('Temporary administrator removed.');
    }
  } finally {
    await db.$disconnect();
  }
}

run().catch(() => {
  console.error(
    'Admin demo failed. Check that npm run dev is running with the generated local database and retry.',
  );
  process.exitCode = 1;
});
