import { Inject, Injectable, Optional } from '@nestjs/common';

import { PrismaService } from '../../core/database/prisma.service.js';
import { AppException } from '../../core/http/app-exception.js';
import { toPage, type Page } from '../../core/http/pagination.js';
import { RolesResolver } from '../../core/http/principal.js';
import { Clock } from '../../core/time/clock.js';
import { Prisma, type User } from '../../generated/prisma/client.js';
import { usersConfig, type UsersConfig } from './config.js';
import type {
  CurrentUserDto,
  RegisterUserDto,
  UserSummaryDto,
} from './dto/user.dto.js';
import { PasswordHasher } from './password-hasher.js';
import { passwordPolicyErrors } from './password-policy.js';

interface AccountCredential {
  passwordHash: string;
  deactivatedAt: Date | null;
}

const invalidAccessToken = () =>
  new AppException(401, 'ACCESS_TOKEN_INVALID', 'Invalid access token');

/** Owns the `users` table. Other modules go through this service. */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hasher: PasswordHasher,
    private readonly clock: Clock,
    @Inject(usersConfig.KEY) private readonly config: UsersConfig,
    @Optional() private readonly roles?: RolesResolver,
  ) {}

  async register(input: RegisterUserDto): Promise<CurrentUserDto> {
    if (!this.config.registrationEnabled) {
      throw new AppException(404, 'NOT_FOUND', 'Registration is disabled');
    }
    this.assertPasswordPolicy(input.password, 'password');
    const passwordHash = await this.hasher.hash(input.password);
    try {
      const user = await this.prisma.user.create({
        data: {
          email: input.email,
          displayName: input.displayName,
          passwordHash,
        },
      });
      return {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        roles: [],
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new AppException(409, 'EMAIL_TAKEN', 'Email already registered');
      }
      throw error;
    }
  }

  /** The signed-in user; a deactivated or deleted account answers 401 like an invalid token. */
  async current(userId: string): Promise<CurrentUserDto> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (user?.deactivatedAt !== null) throw invalidAccessToken();
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      roles: await this.rolesFor(user.id),
    };
  }

  /**
   * A credential snapshot for the active account with these credentials, or null. Unknown emails, wrong passwords
   * and deactivated accounts are indistinguishable to the caller and take comparable time.
   */
  async authenticate(
    email: string,
    password: string,
  ): Promise<{ userId: string; passwordHash: string } | null> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      select: { id: true, passwordHash: true, deactivatedAt: true },
    });
    const valid = await this.hasher.verify(
      user?.passwordHash ?? null,
      password,
    );
    return valid && user !== null && user.deactivatedAt === null
      ? { userId: user.id, passwordHash: user.passwordHash }
      : null;
  }

  async isActive(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { deactivatedAt: true },
    });
    return user !== null && user.deactivatedAt === null;
  }

  async verifyPassword(
    userId: string,
    password: string,
  ): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true, deactivatedAt: true },
    });
    const valid = await this.hasher.verify(
      user?.passwordHash ?? null,
      password,
    );
    return valid && user?.deactivatedAt === null ? user.passwordHash : null;
  }

  /** A password hash is a credential version because each replacement has a fresh salt. */
  async lockAccount(
    tx: Prisma.TransactionClient,
    userId: string,
  ): Promise<AccountCredential | null> {
    const [credential] = await tx.$queryRaw<AccountCredential[]>`
      SELECT password_hash AS "passwordHash", deactivated_at AS "deactivatedAt"
      FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
    return credential ?? null;
  }

  preparePassword(newPassword: string): Promise<string> {
    this.assertPasswordPolicy(newPassword, 'newPassword');
    return this.hasher.hash(newPassword);
  }

  async setPassword(
    tx: Prisma.TransactionClient,
    userId: string,
    passwordHash: string,
  ): Promise<void> {
    await tx.user.update({ where: { id: userId }, data: { passwordHash } });
  }

  /** Returns false when the account does not exist. Idempotent for deactivated accounts. */
  async deactivate(
    userId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<boolean> {
    const { count } = await tx.user.updateMany({
      where: { id: userId, deactivatedAt: null },
      data: { deactivatedAt: this.clock.now() },
    });
    return count > 0 || (await tx.user.count({ where: { id: userId } })) > 0;
  }

  async exists(userId: string): Promise<boolean> {
    return (await this.prisma.user.count({ where: { id: userId } })) === 1;
  }

  async list(
    limit: number,
    cursor?: string,
  ): Promise<Page<Omit<UserSummaryDto, 'roles'>>> {
    const rows = await this.prisma.user.findMany({
      where: cursor === undefined ? {} : { id: { gt: cursor } },
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return toPage(rows, limit, toSummary);
  }

  rolesFor(userId: string): Promise<string[]> {
    return this.roles ? this.roles.rolesFor(userId) : Promise.resolve([]);
  }

  private assertPasswordPolicy(password: string, field: string): void {
    const errors = passwordPolicyErrors(password, field);
    if (errors.length > 0) {
      throw new AppException(422, 'VALIDATION_ERROR', 'Validation failed', {
        errors,
      });
    }
  }
}

function toSummary(user: User): Omit<UserSummaryDto, 'roles'> {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    deactivatedAt: user.deactivatedAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
  };
}
