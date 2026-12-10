import { createSeedClient } from './client.js';
import { seedNotes } from './notes.js';
import { seedRbac } from './rbac.js'; // @module rbac
import { seedUsers } from './users.js'; // @module users

/** Development and test data, one seed file per owning module. Never runs in production. */
async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Seeding is disabled when NODE_ENV=production');
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl === '')
    throw new Error('DATABASE_URL is not set');
  const prisma = createSeedClient(databaseUrl);
  try {
    const results = [
      await seedNotes(prisma),
      await seedUsers(prisma, process.env.SEED_USER_PASSWORD), // @module users
      await seedRbac(prisma), // @module rbac
    ];
    for (const line of results) process.stdout.write(`${line}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `Seed failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
