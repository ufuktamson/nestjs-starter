import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../core/database/prisma.service.js';
import { RolesResolver } from '../../core/http/principal.js';
import type { Role } from './permissions.js';

/** Owns the `user_roles` table and resolves roles for tokens and `CurrentUser`. */
@Injectable()
export class RolesService extends RolesResolver {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async rolesFor(userId: string): Promise<string[]> {
    const rows = await this.prisma.userRole.findMany({
      where: { userId },
      orderBy: { role: 'asc' },
    });
    return rows.map((row) => row.role);
  }

  async rolesForMany(userIds: string[]): Promise<Map<string, string[]>> {
    const rows = await this.prisma.userRole.findMany({
      where: { userId: { in: userIds } },
      orderBy: [{ userId: 'asc' }, { role: 'asc' }],
    });
    const roles = new Map<string, string[]>(userIds.map((id) => [id, []]));
    for (const row of rows) roles.get(row.userId)?.push(row.role);
    return roles;
  }

  /**
   * Replaces a user's roles atomically. A transaction-scoped advisory lock per user serializes
   * concurrent replacements, so the last one wins instead of failing on the primary key.
   */
  async setRoles(userId: string, roles: readonly Role[]): Promise<string[]> {
    const unique = [...new Set(roles)].sort();
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`user_roles:${userId}`}, 0))`;
      await tx.userRole.deleteMany({ where: { userId } });
      await tx.userRole.createMany({
        data: unique.map((role) => ({ userId, role })),
      });
    });
    return unique;
  }
}
