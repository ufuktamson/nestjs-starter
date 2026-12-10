import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// The Prisma CLI does not load .env files; local development keeps DATABASE_URL there.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema',
  migrations: {
    path: 'prisma/migrations',
    seed: 'node dist/prisma/seed/index.js',
  },
  datasource: {
    // `prisma generate` and `prisma validate` need no database; commands that do fail with a clear error.
    url:
      process.env.DATABASE_URL ??
      'postgresql://unset:unset@localhost:5432/unset',
  },
});
