import { SetMetadata } from '@nestjs/common';

export type Permission = 'users:read' | 'users:manage';

/** Roles map to permissions in code; guards check permissions, never role names (security.md). */
const ROLE_PERMISSIONS = {
  admin: ['users:read', 'users:manage'],
  support: ['users:read'],
} as const satisfies Record<string, readonly Permission[]>;

export type Role = keyof typeof ROLE_PERMISSIONS;
export const ROLES = Object.keys(ROLE_PERMISSIONS) as Role[];

export function isRole(value: string): value is Role {
  return Object.hasOwn(ROLE_PERMISSIONS, value);
}

export function permissionsOf(roles: readonly string[]): Set<Permission> {
  return new Set(
    roles.filter(isRole).flatMap((role) => ROLE_PERMISSIONS[role]),
  );
}

export const REQUIRED_PERMISSIONS = 'tamson:requiredPermissions';

/** The caller needs every listed permission. */
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(REQUIRED_PERMISSIONS, permissions);
