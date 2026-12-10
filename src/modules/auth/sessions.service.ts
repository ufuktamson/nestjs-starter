import { Inject, Injectable } from '@nestjs/common';

import { PrismaService } from '../../core/database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { AppException } from '../../core/http/app-exception.js';
import { Clock } from '../../core/time/clock.js';
import { UsersService } from '../users/index.js';
import { AccessTokenService } from './access-token.service.js';
import { authConfig, type AuthConfig } from './config.js';
import type { TokenPairDto } from './dto/session.dto.js';
import { generateRefreshToken, hashRefreshToken } from './refresh-token.js';

type RefreshFailureCode =
  'REFRESH_TOKEN_INVALID' | 'REFRESH_TOKEN_SUPERSEDED' | 'REFRESH_TOKEN_REUSED';
export type RevocationReason =
  'sign-out' | 'reuse' | 'password-change' | 'deactivated';

const REFRESH_TITLES: Record<RefreshFailureCode, string> = {
  REFRESH_TOKEN_INVALID: 'Invalid refresh token',
  REFRESH_TOKEN_SUPERSEDED: 'Refresh token superseded',
  REFRESH_TOKEN_REUSED: 'Refresh token reused',
};

type RefreshOutcome =
  | {
      kind: 'rotated';
      userId: string;
      familyId: string;
      refreshToken: string;
      refreshTokenExpiresAt: Date;
    }
  | { kind: 'failed'; code: RefreshFailureCode };

/** Thrown inside a transaction to roll it back and report an outcome. */
class Rollback extends Error {
  constructor(readonly outcome: RefreshOutcome) {
    super('rollback');
  }
}

/**
 * READ COMMITTED is sufficient: a concurrent UPDATE of the same row waits for the winner's commit
 * and re-checks `rotatedAt IS NULL`, so it claims nothing. Waits are bounded and short.
 */
const TRANSACTION_OPTIONS = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 10_000,
  timeout: 10_000,
};

const minDate = (a: Date, b: Date) => (a.getTime() <= b.getTime() ? a : b);
const addSeconds = (date: Date, seconds: number) =>
  new Date(date.getTime() + seconds * 1000);

/**
 * Sessions of the reference auth API (api-contracts.md#server-behavior): token families,
 * atomic refresh rotation, a grace window for superseded tokens and family revocation on reuse.
 */
@Injectable()
export class SessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly accessTokens: AccessTokenService,
    private readonly clock: Clock,
    @Inject(authConfig.KEY) private readonly config: AuthConfig,
  ) {}

  async signIn(
    email: string,
    password: string,
    deviceName?: string,
  ): Promise<TokenPairDto> {
    const userId = await this.users.authenticate(email, password);
    if (userId === null)
      throw new AppException(
        401,
        'INVALID_CREDENTIALS',
        'Invalid email or password',
      );

    const now = this.clock.now();
    const familyExpiresAt = addSeconds(now, this.config.refreshTokenTtlSeconds);
    const refreshToken = generateRefreshToken();
    const refreshTokenExpiresAt = minDate(
      addSeconds(now, this.config.refreshTokenIdleSeconds),
      familyExpiresAt,
    );
    await this.prisma.authSessionFamily.create({
      data: {
        userId,
        deviceName: deviceName ?? null,
        createdAt: now,
        expiresAt: familyExpiresAt,
        tokens: {
          create: {
            tokenHash: hashRefreshToken(refreshToken),
            createdAt: now,
            expiresAt: refreshTokenExpiresAt,
          },
        },
      },
    });
    return this.tokenPair(userId, refreshToken, refreshTokenExpiresAt);
  }

  /**
   * Rotates a refresh token. The claim is a single conditional UPDATE (hash matches, not yet
   * rotated, not expired) inside the transaction that also stores the successor, so that of
   * several concurrent requests with the same token exactly one succeeds. Losers within the
   * grace window get SUPERSEDED and change nothing; later presentations revoke the family.
   */
  async refresh(refreshToken: string): Promise<TokenPairDto> {
    const outcome = await this.rotate(
      hashRefreshToken(refreshToken),
      this.clock.now(),
    );
    if (outcome.kind === 'failed') {
      throw new AppException(401, outcome.code, REFRESH_TITLES[outcome.code]);
    }
    // Checked after commit, on its own connection: a transaction never waits for a second one.
    if (!(await this.users.isActive(outcome.userId))) {
      await this.revokeFamily(outcome.familyId, 'deactivated');
      throw new AppException(
        401,
        'REFRESH_TOKEN_INVALID',
        REFRESH_TITLES.REFRESH_TOKEN_INVALID,
      );
    }
    return this.tokenPair(
      outcome.userId,
      outcome.refreshToken,
      outcome.refreshTokenExpiresAt,
    );
  }

  /** Sign-out: revokes the token's family. Idempotent; reveals nothing about the token. */
  async revoke(refreshToken: string): Promise<void> {
    const token = await this.prisma.authRefreshToken.findUnique({
      where: { tokenHash: hashRefreshToken(refreshToken) },
      select: { familyId: true },
    });
    if (token) await this.revokeFamily(token.familyId, 'sign-out');
  }

  /** Revokes every family of a user (password change, account deactivation). */
  async revokeAllForUser(
    userId: string,
    reason: RevocationReason,
  ): Promise<number> {
    const { count } = await this.prisma.authSessionFamily.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: this.clock.now(), revokedReason: reason },
    });
    return count;
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    if (!(await this.users.verifyPassword(userId, currentPassword))) {
      throw new AppException(
        401,
        'INVALID_CREDENTIALS',
        'Current password is incorrect',
      );
    }
    await this.users.changePassword(userId, newPassword);
    await this.revokeAllForUser(userId, 'password-change');
  }

  private async rotate(tokenHash: string, now: Date): Promise<RefreshOutcome> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const claim = await tx.authRefreshToken.updateMany({
          where: { tokenHash, rotatedAt: null, expiresAt: { gt: now } },
          data: { rotatedAt: now },
        });
        const token = await tx.authRefreshToken.findUnique({
          where: { tokenHash },
          select: {
            familyId: true,
            rotatedAt: true,
            family: {
              select: { userId: true, expiresAt: true, revokedAt: true },
            },
          },
        });
        if (token === null)
          return { kind: 'failed', code: 'REFRESH_TOKEN_INVALID' } as const;
        const familyActive =
          token.family.revokedAt === null && token.family.expiresAt > now;

        if (claim.count === 1) {
          if (!familyActive)
            throw new Rollback({
              kind: 'failed',
              code: 'REFRESH_TOKEN_INVALID',
            });
          const successor = generateRefreshToken();
          const expiresAt = minDate(
            addSeconds(now, this.config.refreshTokenIdleSeconds),
            token.family.expiresAt,
          );
          await tx.authRefreshToken.create({
            data: {
              familyId: token.familyId,
              tokenHash: hashRefreshToken(successor),
              createdAt: now,
              expiresAt,
            },
          });
          return {
            kind: 'rotated',
            userId: token.family.userId,
            familyId: token.familyId,
            refreshToken: successor,
            refreshTokenExpiresAt: expiresAt,
          } as const;
        }

        if (!familyActive || token.rotatedAt === null) {
          return { kind: 'failed', code: 'REFRESH_TOKEN_INVALID' } as const;
        }
        if (
          now.getTime() - token.rotatedAt.getTime() <
          this.config.reuseGraceSeconds * 1000
        ) {
          return { kind: 'failed', code: 'REFRESH_TOKEN_SUPERSEDED' } as const;
        }
        await tx.authSessionFamily.updateMany({
          where: { id: token.familyId, revokedAt: null },
          data: { revokedAt: now, revokedReason: 'reuse' },
        });
        return { kind: 'failed', code: 'REFRESH_TOKEN_REUSED' } as const;
      }, TRANSACTION_OPTIONS);
    } catch (error) {
      if (error instanceof Rollback) return error.outcome;
      throw error;
    }
  }

  private async revokeFamily(
    familyId: string,
    reason: RevocationReason,
  ): Promise<void> {
    await this.prisma.authSessionFamily.updateMany({
      where: { id: familyId, revokedAt: null },
      data: { revokedAt: this.clock.now(), revokedReason: reason },
    });
  }

  private async tokenPair(
    userId: string,
    refreshToken: string,
    refreshTokenExpiresAt: Date,
  ): Promise<TokenPairDto> {
    const access = await this.accessTokens.issue(
      userId,
      await this.users.rolesFor(userId),
    );
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      refreshToken,
      refreshTokenExpiresAt: refreshTokenExpiresAt.toISOString(),
      tokenType: 'Bearer',
    };
  }
}
