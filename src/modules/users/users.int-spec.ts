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
  httpClient,
  resetDatabase,
} from '../../../test/support/app.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { UsersService } from './users.service.js';

const PASSWORD = 'violet anchor maple orbit';

describe('users over HTTP against PostgreSQL', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetDatabase(app);
  });

  it('registers an account with a normalized email and an argon2id hash', async () => {
    const response = await httpClient(app)
      .post('/v1/users')
      .send({
        email: '  Alice@Example.COM ',
        password: PASSWORD,
        displayName: ' Alice ',
      })
      .expect(201);
    expect(response.body).toEqual({
      id: expect.any(String) as string,
      email: 'alice@example.com',
      displayName: 'Alice',
      roles: [],
    });
    const stored = await app
      .get(PrismaService)
      .user.findUniqueOrThrow({ where: { email: 'alice@example.com' } });
    expect(stored.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(JSON.stringify(response.body)).not.toContain('argon2');
  });

  it('answers one 201 and 409 EMAIL_TAKEN for the rest of 10 concurrent registrations', async () => {
    const responses = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        httpClient(app)
          .post('/v1/users')
          .send({
            email: index % 2 === 0 ? 'bob@example.com' : 'BOB@example.com',
            password: PASSWORD,
            displayName: `Bob ${String(index)}`,
          }),
      ),
    );
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([201, ...Array<number>(9).fill(409)]);
    for (const response of responses.filter((r) => r.status === 409)) {
      expect(response.body).toMatchObject({ code: 'EMAIL_TAKEN' });
    }
    expect(await app.get(PrismaService).user.count()).toBe(1);
  });

  it('rejects short, long and common passwords and unknown fields', async () => {
    const http = httpClient(app);
    const attempt = (body: Record<string, unknown>) =>
      http
        .post('/v1/users')
        .send({ email: 'carol@example.com', displayName: 'Carol', ...body });
    const short = await attempt({ password: 'short' }).expect(422);
    expect(short.body).toMatchObject({ code: 'VALIDATION_ERROR' });
    await attempt({ password: 'x'.repeat(129) }).expect(422);
    const common = await attempt({ password: 'Password1234' }).expect(422);
    expect(common.body).toMatchObject({
      errors: [{ field: 'password', code: 'commonPassword' }],
    });
    await attempt({ password: PASSWORD, isAdmin: true }).expect(422);
    expect(await app.get(PrismaService).user.count()).toBe(0);
  });

  it('authenticates only active accounts with the right password', async () => {
    const users = app.get(UsersService);
    const { id } = await users.register({
      email: 'dave@example.com',
      password: PASSWORD,
      displayName: 'Dave',
    });
    expect(
      await users.authenticate(' DAVE@example.com', PASSWORD),
    ).toMatchObject({ userId: id });
    expect(await users.authenticate('dave@example.com', 'wrong')).toBeNull();
    expect(await users.authenticate('nobody@example.com', PASSWORD)).toBeNull();
    expect(await users.deactivate(id)).toBe(true);
    expect(await users.deactivate(id)).toBe(true);
    expect(await users.authenticate('dave@example.com', PASSWORD)).toBeNull();
    expect(await users.isActive(id)).toBe(false);
    await expect(users.current(id)).rejects.toMatchObject({
      code: 'ACCESS_TOKEN_INVALID',
    });
    expect(await users.deactivate('00000000-0000-7000-8000-000000000000')).toBe(
      false,
    );
  });
});

describe('users with registration disabled', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    vi.stubEnv('REGISTRATION_ENABLED', 'false');
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('answers 404 so that clients hide registration', async () => {
    const response = await httpClient(app)
      .post('/v1/users')
      .send({
        email: 'erin@example.com',
        password: PASSWORD,
        displayName: 'Erin',
      })
      .expect(404);
    expect(response.body).toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });
});
