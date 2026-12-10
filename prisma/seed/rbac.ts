import type { SeedClient } from './client.js';

const DEMO_EMAIL = 'demo@example.com';

/** Makes the demo account an administrator, if it exists. */
export async function seedRbac(prisma: SeedClient): Promise<string> {
  const user = await prisma.user.findUnique({
    where: { email: DEMO_EMAIL },
    select: { id: true },
  });
  if (!user) return 'rbac: skipped (no demo account)';
  await prisma.userRole.upsert({
    where: { userId_role: { userId: user.id, role: 'admin' } },
    create: { userId: user.id, role: 'admin' },
    update: {},
  });
  return `rbac: ${DEMO_EMAIL} has the admin role`;
}
