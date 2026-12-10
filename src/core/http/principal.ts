import {
  applyDecorators,
  createParamDecorator,
  SetMetadata,
  type ExecutionContext,
} from '@nestjs/common';
import { ApiExtension } from '@nestjs/swagger';
import type { Request } from 'express';

import { AppException } from './app-exception.js';

/**
 * The authenticated caller, set on the request by an authentication guard.
 * @public Extension point: optional modules use it; Knip keeps it when none is installed.
 */
export interface Principal {
  userId: string;
  roles: readonly string[];
}

declare module 'express-serve-static-core' {
  interface Request {
    principal?: Principal;
  }
}

/** @public Read by authentication guards. */
export const IS_PUBLIC = 'tamson:isPublic';
export const PUBLIC_EXTENSION = 'x-public';

/**
 * Marks a route or controller as reachable without authentication. Without the auth module every
 * route is public; with it, everything else is denied by default (security.md).
 */
export const Public = (): MethodDecorator & ClassDecorator =>
  applyDecorators(
    SetMetadata(IS_PUBLIC, true),
    ApiExtension(PUBLIC_EXTENSION, true),
  );

/**
 * The current principal; answers 401 when no authentication guard has set one.
 * @public Extension point for authenticated routes.
 */
export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, context: ExecutionContext) => {
    const principal = context.switchToHttp().getRequest<Request>().principal;
    if (!principal)
      throw new AppException(401, 'UNAUTHENTICATED', 'Authentication required');
    return principal;
  },
);

/**
 * Supplies a user's roles. The rbac module provides it; without rbac users have no roles.
 * Abstract class so that it works as an injection token.
 * @public Extension point.
 */
export abstract class RolesResolver {
  abstract rolesFor(userId: string): Promise<string[]>;
}
