import {
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { AppException } from '../../core/http/app-exception.js';
import {
  permissionsOf,
  REQUIRED_PERMISSIONS,
  type Permission,
} from './permissions.js';

/**
 * Global guard after authentication: routes with `@RequirePermissions()` need every listed
 * permission, derived from the roles in the access token.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Permission[] | undefined>(
      REQUIRED_PERMISSIONS,
      [context.getHandler(), context.getClass()],
    );
    if (required === undefined || required.length === 0) return true;
    const principal = context.switchToHttp().getRequest<Request>().principal;
    const granted = permissionsOf(principal?.roles ?? []);
    if (!required.every((permission) => granted.has(permission))) {
      throw new AppException(403, 'FORBIDDEN', 'Missing permission', {
        detail: `Requires ${required.join(', ')}.`,
      });
    }
    return true;
  }
}
