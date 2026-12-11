import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  createTestApp,
  ManualClock,
  resetDatabase,
} from '../../../test/support/app.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { AppException } from '../../core/http/app-exception.js';
import { UsersService } from '../users/index.js';
import { authConfig, type AuthConfig } from './config.js';
import { hashRefreshToken } from './refresh-token.js';
import { SessionsService } from './sessions.service.js';

const PASSWORD = 'violet anchor maple orbit';

/** The `code` of a rejected call, or 'OK'. */
async function outcome(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    if (error instanceof AppException) return error.code;
    throw error;
  }
}

describe('SessionsService against PostgreSQL', () => {
  const clock = new ManualClock();
  let app: NestExpressApplication;
  let sessions: SessionsService;
  let users: UsersService;
  let prisma: PrismaService;
  let config: AuthConfig;

  async function signUp(email = 'alice@example.com') {
    const user = await users.register({
      email,
      password: PASSWORD,
      displayName: email.split('@')[0] ?? email,
    });
    const pair = await sessions.signIn(email, PASSWORD, 'test device');
    return { user, pair };
  }

  const familyOf = async (refreshToken: string) => {
    const token = await prisma.authRefreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(refreshToken) },
      include: { family: true },
    });
    return token.family;
  };

  beforeAll(async () => {
    app = await createTestApp({ clock });
    sessions = app.get(SessionsService);
    users = app.get(UsersService);
    prisma = app.get(PrismaService);
    config = app.get<AuthConfig>(authConfig.KEY);
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetDatabase(app);
  });

  it('stores only a SHA-256 hash of the refresh token', async () => {
    const { pair } = await signUp();
    const rows = await prisma.authRefreshToken.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).toBe(hashRefreshToken(pair.refreshToken));
    expect(rows[0]?.tokenHash).not.toContain(pair.refreshToken);
    expect(pair.refreshToken).toMatch(/^[\w-]{43}$/);
  });

  it('lets exactly one of 25 parallel refreshes of one token succeed', async () => {
    const { pair } = await signUp();
    const results = await Promise.all(
      Array.from({ length: 25 }, () =>
        outcome(sessions.refresh(pair.refreshToken)),
      ),
    );
    expect(results.filter((result) => result === 'OK')).toHaveLength(1);
    expect(
      results.filter((result) => result === 'REFRESH_TOKEN_SUPERSEDED'),
    ).toHaveLength(24);

    const family = await familyOf(pair.refreshToken);
    expect(family.revokedAt).toBeNull();
    const tokens = await prisma.authRefreshToken.findMany({
      where: { familyId: family.id },
    });
    expect(tokens).toHaveLength(2);
    expect(tokens.filter((token) => token.rotatedAt === null)).toHaveLength(1);
  });

  it('serializes parallel refreshes across several token families of one user', async () => {
    const { pair } = await signUp();
    const second = await sessions.signIn(
      'alice@example.com',
      PASSWORD,
      'phone',
    );
    const results = await Promise.all(
      [pair, second].flatMap((tokens) =>
        Array.from({ length: 10 }, () =>
          outcome(sessions.refresh(tokens.refreshToken)),
        ),
      ),
    );
    expect(results.filter((result) => result === 'OK')).toHaveLength(2);
    expect(await prisma.authRefreshToken.count()).toBe(4);
  });

  it('answers SUPERSEDED inside the grace window and changes nothing', async () => {
    const { pair } = await signUp();
    const rotated = await sessions.refresh(pair.refreshToken);
    clock.advance(config.reuseGraceSeconds - 1);

    expect(await outcome(sessions.refresh(pair.refreshToken))).toBe(
      'REFRESH_TOKEN_SUPERSEDED',
    );
    expect((await familyOf(pair.refreshToken)).revokedAt).toBeNull();
    expect(await prisma.authRefreshToken.count()).toBe(2);
    expect(await outcome(sessions.refresh(rotated.refreshToken))).toBe('OK');
  });

  it('answers REUSED after the grace window and revokes the whole family', async () => {
    const { pair } = await signUp();
    const rotated = await sessions.refresh(pair.refreshToken);
    clock.advance(config.reuseGraceSeconds);

    expect(await outcome(sessions.refresh(pair.refreshToken))).toBe(
      'REFRESH_TOKEN_REUSED',
    );
    const family = await familyOf(pair.refreshToken);
    expect(family.revokedAt).not.toBeNull();
    expect(family.revokedReason).toBe('reuse');
    // The legitimate holder's successor dies with the family.
    expect(await outcome(sessions.refresh(rotated.refreshToken))).toBe(
      'REFRESH_TOKEN_INVALID',
    );
    expect(await prisma.authRefreshToken.count()).toBe(2);
  });

  it('revokes the family once when a reused token is replayed in parallel', async () => {
    const { pair } = await signUp();
    await sessions.refresh(pair.refreshToken);
    clock.advance(config.reuseGraceSeconds + 1);

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        outcome(sessions.refresh(pair.refreshToken)),
      ),
    );
    expect(results).toContain('REFRESH_TOKEN_REUSED');
    expect(
      results.every(
        (result) =>
          result === 'REFRESH_TOKEN_REUSED' ||
          result === 'REFRESH_TOKEN_INVALID',
      ),
    ).toBe(true);
    expect(await prisma.authRefreshToken.count()).toBe(2);
    expect((await familyOf(pair.refreshToken)).revokedReason).toBe('reuse');
  });

  it('rejects unknown and idle-expired tokens without side effects', async () => {
    const { pair } = await signUp();
    expect(await outcome(sessions.refresh('not-a-real-token'))).toBe(
      'REFRESH_TOKEN_INVALID',
    );

    clock.advance(config.refreshTokenIdleSeconds);
    expect(await outcome(sessions.refresh(pair.refreshToken))).toBe(
      'REFRESH_TOKEN_INVALID',
    );
    const family = await familyOf(pair.refreshToken);
    expect(family.revokedAt).toBeNull();
    expect(await prisma.authRefreshToken.count()).toBe(1);
  });

  it('caps every successor at the absolute family lifetime', async () => {
    const { pair } = await signUp();
    let current = pair.refreshToken;
    // Rotate just inside the idle window until the absolute lifetime is reached.
    const step = config.refreshTokenIdleSeconds - 60;
    let elapsed = 0;
    while (elapsed + step < config.refreshTokenTtlSeconds) {
      clock.advance(step);
      elapsed += step;
      current = (await sessions.refresh(current)).refreshToken;
    }
    const family = await familyOf(current);
    const latest = await prisma.authRefreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(current) },
    });
    expect(latest.expiresAt.getTime()).toBeLessThanOrEqual(
      family.expiresAt.getTime(),
    );
    clock.advance(config.refreshTokenTtlSeconds - elapsed);
    expect(await outcome(sessions.refresh(current))).toBe(
      'REFRESH_TOKEN_INVALID',
    );
  });

  it('signs out one family only, idempotently', async () => {
    const { pair } = await signUp();
    const other = await sessions.signIn('alice@example.com', PASSWORD);

    await sessions.revoke(pair.refreshToken);
    await sessions.revoke(pair.refreshToken);
    await sessions.revoke('unknown-token');

    const family = await familyOf(pair.refreshToken);
    expect(family.revokedReason).toBe('sign-out');
    expect(await outcome(sessions.refresh(pair.refreshToken))).toBe(
      'REFRESH_TOKEN_INVALID',
    );
    expect(await outcome(sessions.refresh(other.refreshToken))).toBe('OK');
  });

  it('never lets a refresh that races a sign-out produce a usable token', async () => {
    const { pair } = await signUp();
    const [refreshed] = await Promise.all([
      sessions.refresh(pair.refreshToken).catch(() => null),
      sessions.revoke(pair.refreshToken),
    ]);
    expect((await familyOf(pair.refreshToken)).revokedAt).not.toBeNull();
    if (refreshed !== null) {
      expect(await outcome(sessions.refresh(refreshed.refreshToken))).toBe(
        'REFRESH_TOKEN_INVALID',
      );
    }
  });

  it('keeps accounts isolated: one user’s events never touch another’s sessions', async () => {
    const alice = await signUp('alice@example.com');
    const bob = await signUp('bob@example.com');

    await sessions.refresh(alice.pair.refreshToken);
    clock.advance(config.reuseGraceSeconds);
    expect(await outcome(sessions.refresh(alice.pair.refreshToken))).toBe(
      'REFRESH_TOKEN_REUSED',
    );
    await sessions.changePassword(
      alice.user.id,
      PASSWORD,
      'a different long passphrase',
    );

    expect((await familyOf(bob.pair.refreshToken)).revokedAt).toBeNull();
    expect(await outcome(sessions.refresh(bob.pair.refreshToken))).toBe('OK');
  });

  it('revokes every family of the user on password change', async () => {
    const { user, pair } = await signUp();
    const second = await sessions.signIn('alice@example.com', PASSWORD);

    expect(
      await outcome(
        sessions.changePassword(user.id, 'wrong password!', 'new passphrase 1'),
      ),
    ).toBe('INVALID_CREDENTIALS');
    expect(
      await outcome(sessions.changePassword(user.id, PASSWORD, 'short')),
    ).toBe('VALIDATION_ERROR');

    await sessions.changePassword(user.id, PASSWORD, 'new passphrase 12');

    for (const token of [pair.refreshToken, second.refreshToken]) {
      const family = await familyOf(token);
      expect(family.revokedReason).toBe('password-change');
      expect(await outcome(sessions.refresh(token))).toBe(
        'REFRESH_TOKEN_INVALID',
      );
    }
    expect(await outcome(sessions.signIn('alice@example.com', PASSWORD))).toBe(
      'INVALID_CREDENTIALS',
    );
    expect(
      await outcome(sessions.signIn('alice@example.com', 'new passphrase 12')),
    ).toBe('OK');
  });

  it('rolls back the password update if PostgreSQL refuses family revocation', async () => {
    const { user, pair } = await signUp();
    await prisma.$executeRaw`
      ALTER TABLE auth_session_families ADD CONSTRAINT review_revoke_failure
      CHECK (revoked_reason IS DISTINCT FROM 'password-change')`;
    try {
      await expect(
        sessions.changePassword(
          user.id,
          PASSWORD,
          'updated credential passphrase',
        ),
      ).rejects.toThrow();
      expect(await outcome(sessions.signIn(user.email, PASSWORD))).toBe('OK');
      expect(
        await outcome(
          sessions.signIn(user.email, 'updated credential passphrase'),
        ),
      ).toBe('INVALID_CREDENTIALS');
      expect(await outcome(sessions.refresh(pair.refreshToken))).toBe('OK');
    } finally {
      await prisma.$executeRaw`ALTER TABLE auth_session_families DROP CONSTRAINT review_revoke_failure`;
    }
  });

  it.each(['password change', 'deactivation'] as const)(
    'rejects sign-in paused after password verification when %s commits first',
    async (transition) => {
      const { user, pair } = await signUp();
      const verified = Promise.withResolvers<undefined>();
      const resume = Promise.withResolvers<undefined>();
      const authenticate = users.authenticate.bind(users);
      vi.spyOn(users, 'authenticate').mockImplementationOnce(
        async (...input) => {
          const credential = await authenticate(...input);
          expect(credential?.userId).toBe(user.id);
          verified.resolve(undefined);
          await resume.promise;
          return credential;
        },
      );
      const pending = outcome(sessions.signIn(user.email, PASSWORD));
      await verified.promise;
      try {
        if (transition === 'password change')
          await sessions.changePassword(
            user.id,
            PASSWORD,
            'updated credential passphrase',
          );
        else expect(await sessions.deactivateAccount(user.id)).toBe(true);
      } finally {
        resume.resolve(undefined);
      }
      expect(await pending).toBe('INVALID_CREDENTIALS');
      expect(await outcome(sessions.refresh(pair.refreshToken))).toBe(
        'REFRESH_TOKEN_INVALID',
      );
      expect(
        await prisma.authSessionFamily.count({ where: { userId: user.id } }),
      ).toBe(1);
      if (transition === 'password change') {
        const fresh = await sessions.signIn(
          user.email,
          'updated credential passphrase',
        );
        expect(await outcome(sessions.refresh(fresh.refreshToken))).toBe('OK');
      } else {
        expect(await sessions.deactivateAccount(user.id)).toBe(true);
        expect(await users.isActive(user.id)).toBe(false);
      }
    },
  );

  it('makes a password change wait for a sign-in that holds the account lock, then revokes it', async () => {
    const { user } = await signUp();
    const locked = Promise.withResolvers<undefined>();
    const resume = Promise.withResolvers<undefined>();
    const lockAccount = users.lockAccount.bind(users);
    vi.spyOn(users, 'lockAccount').mockImplementationOnce(async (...input) => {
      const account = await lockAccount(...input);
      locked.resolve(undefined);
      await resume.promise;
      return account;
    });
    const late = sessions.signIn(user.email, PASSWORD, 'late device');
    await locked.promise;
    let changed = false;
    const change = sessions
      .changePassword(user.id, PASSWORD, 'updated credential passphrase')
      .then(() => {
        changed = true;
      });
    try {
      // The sign-in transaction holds the user row lock: the change cannot commit yet.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(changed).toBe(false);
    } finally {
      resume.resolve(undefined);
    }
    const pair = await late;
    await change;
    expect(await outcome(sessions.refresh(pair.refreshToken))).toBe(
      'REFRESH_TOKEN_INVALID',
    );
    expect(
      await prisma.authSessionFamily.count({
        where: { userId: user.id, revokedAt: null },
      }),
    ).toBe(0);
  });

  it('refuses to refresh for a deactivated account and revokes that family', async () => {
    const { user, pair } = await signUp();
    await users.deactivate(user.id);

    expect(await outcome(sessions.refresh(pair.refreshToken))).toBe(
      'REFRESH_TOKEN_INVALID',
    );
    expect((await familyOf(pair.refreshToken)).revokedReason).toBe(
      'deactivated',
    );
  });

  it('does not reveal whether an account exists when sign-in fails', async () => {
    const { user } = await signUp();
    const unknown = await outcome(
      sessions.signIn('nobody@example.com', PASSWORD),
    );
    const wrong = await outcome(
      sessions.signIn('alice@example.com', 'wrong password!'),
    );
    await users.deactivate(user.id);
    const deactivated = await outcome(
      sessions.signIn('alice@example.com', PASSWORD),
    );
    expect([unknown, wrong, deactivated]).toEqual([
      'INVALID_CREDENTIALS',
      'INVALID_CREDENTIALS',
      'INVALID_CREDENTIALS',
    ]);
    expect(await prisma.authSessionFamily.count()).toBe(1);
  });
});
