import {
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { AppException } from '../../core/http/app-exception.js';
import { IS_PUBLIC } from '../../core/http/principal.js';
import { AccessTokenService } from './access-token.service.js';

/**
 * Global guard: every route needs a valid bearer access token unless it is marked `@Public()`
 * (deny by default). It runs before any handler, so a rejected request has no effect.
 */
@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: AccessTokenService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PUBLIC,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic === true) return true;

    const request = context.switchToHttp().getRequest<Request>();
    const [scheme, token, ...rest] = (
      request.headers.authorization ?? ''
    ).split(' ');
    const principal =
      scheme?.toLowerCase() === 'bearer' &&
      token !== undefined &&
      token !== '' &&
      rest.length === 0
        ? await this.tokens.verify(token)
        : null;
    if (principal === null) {
      throw new AppException(
        401,
        'ACCESS_TOKEN_INVALID',
        'Invalid access token',
      );
    }
    request.principal = principal;
    return true;
  }
}
