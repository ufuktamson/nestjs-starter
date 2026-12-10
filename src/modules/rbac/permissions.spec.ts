import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';

import type { Principal } from '../../core/http/principal.js';
import {
  isRole,
  permissionsOf,
  RequirePermissions,
  type Permission,
} from './permissions.js';
import { PermissionsGuard } from './permissions.guard.js';

class Routes {
  open(): void {
    // No permission metadata.
  }

  @RequirePermissions('users:read')
  read(): void {
    // Needs users:read.
  }

  @RequirePermissions('users:read', 'users:manage')
  manage(): void {
    // Needs both.
  }
}

const contextFor = (
  handler: keyof Routes,
  principal?: Principal,
): ExecutionContext =>
  ({
    getHandler: () => Routes.prototype[handler],
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => ({ principal }) }),
  }) as unknown as ExecutionContext;

const guard = new PermissionsGuard(new Reflector());
const allowed = (handler: keyof Routes, roles?: string[]) => {
  try {
    return guard.canActivate(
      contextFor(
        handler,
        roles === undefined ? undefined : { userId: 'u', roles },
      ),
    );
  } catch {
    return false;
  }
};

describe('permissions', () => {
  it('maps roles to permissions and ignores unknown roles', () => {
    expect([...permissionsOf(['support'])]).toEqual(['users:read']);
    expect(permissionsOf(['admin'])).toEqual(
      new Set<Permission>(['users:read', 'users:manage']),
    );
    expect(permissionsOf(['root', 'toString', '__proto__']).size).toBe(0);
    expect(isRole('toString')).toBe(false);
  });

  it('requires every listed permission', () => {
    expect(allowed('open', [])).toBe(true);
    expect(allowed('read', ['support'])).toBe(true);
    expect(allowed('manage', ['support'])).toBe(false);
    expect(allowed('manage', ['admin'])).toBe(true);
    expect(allowed('read', ['root'])).toBe(false);
    expect(allowed('read')).toBe(false);
  });

  it('answers 403 FORBIDDEN naming the missing permissions', () => {
    expect(() =>
      guard.canActivate(contextFor('manage', { userId: 'u', roles: [] })),
    ).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }));
  });
});
