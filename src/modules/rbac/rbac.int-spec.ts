import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createTestApp,
  httpClient,
  resetDatabase,
} from '../../../test/support/app.js';
import { signedInUser } from '../../../test/support/auth.js';
import { SessionsService } from '../auth/index.js';
import { ROLES, type Role } from './permissions.js';
import { RolesService } from './roles.service.js';

const MISSING_ID = '00000000-0000-7000-8000-000000000000';

describe('rbac against PostgreSQL', () => {
  let app: NestExpressApplication;

  /** A signed-in user whose access token carries the given roles. */
  async function withRoles(roles: Role[]) {
    const session = await signedInUser(app);
    await app.get(RolesService).setRoles(session.user.id, roles);
    const tokens = await app
      .get(SessionsService)
      .refresh(session.tokens.refreshToken);
    return {
      ...session,
      tokens,
      headers: { Authorization: `Bearer ${tokens.accessToken}` },
    };
  }

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetDatabase(app);
  });

  it('denies admin routes without the permission and unknown roles grant nothing', async () => {
    const plain = await signedInUser(app);
    const http = httpClient(app);
    const denied = await http
      .get('/v1/admin/users')
      .set(plain.headers)
      .expect(403);
    expect(denied.body).toMatchObject({ code: 'FORBIDDEN', status: 403 });
    await http.get('/v1/admin/users').expect(401);

    const support = await withRoles(['support']);
    await http.get('/v1/admin/users').set(support.headers).expect(200);
    await http
      .put(`/v1/admin/users/${plain.user.id}/roles`)
      .set(support.headers)
      .send({ roles: ['admin'] })
      .expect(403);
    await http
      .put(`/v1/admin/users/${plain.user.id}/roles`)
      .set((await withRoles(['admin'])).headers)
      .send({ roles: ['superuser'] })
      .expect(422);
  });

  it('lists users with roles and assigns roles that reach tokens and CurrentUser', async () => {
    const admin = await withRoles(['admin']);
    const target = await signedInUser(app);
    const http = httpClient(app);

    const page = await http
      .get('/v1/admin/users?limit=1')
      .set(admin.headers)
      .expect(200);
    const body = page.body as {
      data: { id: string; roles: string[] }[];
      nextCursor: string | null;
    };
    expect(body.data).toHaveLength(1);
    expect(body.nextCursor).not.toBeNull();
    expect(JSON.stringify(body)).not.toContain('passwordHash');

    const assigned = await http
      .put(`/v1/admin/users/${target.user.id}/roles`)
      .set(admin.headers)
      .send({ roles: ['support', 'support'] })
      .expect(200);
    expect(assigned.body).toEqual(['support']);

    const refreshed = await app
      .get(SessionsService)
      .refresh(target.tokens.refreshToken);
    const me = await http
      .get('/v1/users/me')
      .set('Authorization', `Bearer ${refreshed.accessToken}`)
      .expect(200);
    expect(me.body).toMatchObject({ roles: ['support'] });

    await http
      .put(`/v1/admin/users/${MISSING_ID}/roles`)
      .set(admin.headers)
      .send({ roles: [] })
      .expect(404);
  });

  it('serializes concurrent role replacements: the last one wins, none fails', async () => {
    const target = await signedInUser(app);
    const roles = app.get(RolesService);
    const sets: Role[][] = [['admin'], ['support'], [...ROLES], []];
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, (_, index) =>
        roles.setRoles(target.user.id, sets[index % sets.length] ?? []),
      ),
    );
    expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
    const final = await roles.rolesFor(target.user.id);
    expect(sets.map((set) => [...set].sort())).toContainEqual(final);
  });

  it('deactivates an account, revoking its sessions, but never the caller’s own', async () => {
    const admin = await withRoles(['admin']);
    const target = await signedInUser(app);
    const http = httpClient(app);

    await http
      .post(`/v1/admin/users/${admin.user.id}/deactivate`)
      .set(admin.headers)
      .expect(409);
    await http
      .post(`/v1/admin/users/${MISSING_ID}/deactivate`)
      .set(admin.headers)
      .expect(404);
    await http
      .post('/v1/admin/users/not-a-uuid/deactivate')
      .set(admin.headers)
      .expect(422);

    await http
      .post(`/v1/admin/users/${target.user.id}/deactivate`)
      .set(admin.headers)
      .expect(204);
    const refused = await http
      .post('/v1/auth/sessions/refresh')
      .send({ refreshToken: target.tokens.refreshToken })
      .expect(401);
    expect(refused.body).toMatchObject({ code: 'REFRESH_TOKEN_INVALID' });
    // The access token still verifies, but the account no longer resolves.
    await http.get('/v1/users/me').set(target.headers).expect(401);
  });
});
