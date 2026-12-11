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
type RevocationReason =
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
      refreshToken: string;
      refreshTokenExpiresAt: Date;
    }
  | { kind: 'failed'; code: RefreshFailureCode };

/**
 * Account operations lock the user first. Rotation then locks the family before changing tokens.
 * Sign-out only updates the family and never takes a user or token lock afterwards.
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
    const verified = await this.users.authenticate(email, password);
    if (verified === null)
      throw new AppException(
        401,
        'INVALID_CREDENTIALS',
        'Invalid email or password',
      );

    const { userId, passwordHash } = verified;
    const now = this.clock.now();
    const familyExpiresAt = addSeconds(now, this.config.refreshTokenTtlSeconds);
    const refreshToken = generateRefreshToken();
    const refreshTokenExpiresAt = minDate(
      addSeconds(now, this.config.refreshTokenIdleSeconds),
      familyExpiresAt,
    );
    await this.prisma.$transaction(async (tx) => {
      const account = await this.users.lockAccount(tx, userId);
      if (
        account?.deactivatedAt !== null ||
        account.passwordHash !== passwordHash
      )
        throw new AppException(
          401,
          'INVALID_CREDENTIALS',
          'Invalid email or password',
        );

      await tx.authSessionFamily.create({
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
    }, TRANSACTION_OPTIONS);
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

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const invalid = () =>
      new AppException(
        401,
        'INVALID_CREDENTIALS',
        'Current password is incorrect',
      );
    const verifiedHash = await this.users.verifyPassword(
      userId,
      currentPassword,
    );
    if (verifiedHash === null) throw invalid();
    const replacement = await this.users.preparePassword(newPassword);
    await this.prisma.$transaction(async (tx) => {
      const account = await this.users.lockAccount(tx, userId);
      if (
        account?.deactivatedAt !== null ||
        account.passwordHash !== verifiedHash
      )
        throw invalid();
      await this.users.setPassword(tx, userId, replacement);
      await this.revokeAllForUser(tx, userId, 'password-change');
    }, TRANSACTION_OPTIONS);
  }

  async deactivateAccount(userId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      if (!(await this.users.lockAccount(tx, userId))) return false;
      await this.users.deactivate(userId, tx);
      await this.revokeAllForUser(tx, userId, 'deactivated');
      return true;
    }, TRANSACTION_OPTIONS);
  }

  private async revokeAllForUser(
    tx: Prisma.TransactionClient,
    userId: string,
    reason: RevocationReason,
  ): Promise<void> {
    await tx.authSessionFamily.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: this.clock.now(), revokedReason: reason },
    });
  }

  private async rotate(
    tokenHash: string,
    receivedAt: Date,
  ): Promise<RefreshOutcome> {
    return this.prisma.$transaction(async (tx): Promise<RefreshOutcome> => {
      const reference = await tx.authRefreshToken.findUnique({
        where: { tokenHash },
        select: { familyId: true, family: { select: { userId: true } } },
      });
      if (!reference) return { kind: 'failed', code: 'REFRESH_TOKEN_INVALID' };
      const {
        familyId,
        family: { userId },
      } = reference;
      const account = await this.users.lockAccount(tx, userId);
      if (account?.deactivatedAt !== null) {
        await this.revokeFamily(familyId, 'deactivated', tx);
        return { kind: 'failed', code: 'REFRESH_TOKEN_INVALID' };
      }

      const [family] = await tx.$queryRaw<
        { expiresAt: Date; revokedAt: Date | null }[]
      >`
        SELECT expires_at AS "expiresAt", revoked_at AS "revokedAt"
        FROM auth_session_families WHERE id = ${familyId}::uuid FOR NO KEY UPDATE`;
      const now = this.clock.now();
      if (family?.revokedAt !== null || family.expiresAt <= now)
        return { kind: 'failed', code: 'REFRESH_TOKEN_INVALID' };

      const claim = await tx.authRefreshToken.updateMany({
        where: { tokenHash, rotatedAt: null, expiresAt: { gt: now } },
        data: { rotatedAt: now },
      });
      if (claim.count === 1) {
        const successor = generateRefreshToken();
        const expiresAt = minDate(
          addSeconds(now, this.config.refreshTokenIdleSeconds),
          family.expiresAt,
        );
        await tx.authRefreshToken.create({
          data: {
            familyId,
            tokenHash: hashRefreshToken(successor),
            createdAt: now,
            expiresAt,
          },
        });
        return {
          kind: 'rotated',
          userId,
          refreshToken: successor,
          refreshTokenExpiresAt: expiresAt,
        };
      }

      const token = await tx.authRefreshToken.findUnique({
        where: { tokenHash },
        select: { rotatedAt: true },
      });
      if (!token?.rotatedAt)
        return { kind: 'failed', code: 'REFRESH_TOKEN_INVALID' };
      if (
        receivedAt.getTime() - token.rotatedAt.getTime() <
        this.config.reuseGraceSeconds * 1000
      )
        return { kind: 'failed', code: 'REFRESH_TOKEN_SUPERSEDED' };

      await this.revokeFamily(familyId, 'reuse', tx);
      return { kind: 'failed', code: 'REFRESH_TOKEN_REUSED' };
    }, TRANSACTION_OPTIONS);
  }

  private async revokeFamily(
    familyId: string,
    reason: RevocationReason,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await tx.authSessionFamily.updateMany({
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
