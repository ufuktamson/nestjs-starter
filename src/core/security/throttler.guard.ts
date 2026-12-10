import { Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerLimitDetail } from '@nestjs/throttler';
import type { ExecutionContext } from '@nestjs/common';

import { AppException } from '../http/app-exception.js';

/**
 * The global rate limiter. Clients are tracked by `req.ip`, which honors the explicit
 * `TRUST_PROXY` setting. The guard has already set `Retry-After` when this runs.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override throwThrottlingException(
    _context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    throw new AppException(429, 'RATE_LIMITED', 'Too many requests', {
      detail: `Retry after ${detail.timeToBlockExpire} seconds.`,
    });
  }
}
