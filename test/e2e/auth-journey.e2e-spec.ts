import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApp, httpClient, resetDatabase } from '../support/app.js';

interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

/** A client's whole session lifecycle through the public HTTP API only. */
describe('account and session journey', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase(app);
  });
  afterAll(async () => {
    await app.close();
  });

  it('registers, signs in, refreshes, works and signs out', async () => {
    const http = httpClient(app);
    const credentials = {
      email: 'journey@example.com',
      password: 'lantern orbit violet harbor',
    };
    await http
      .post('/v1/users')
      .send({ ...credentials, displayName: 'Journey' })
      .expect(201);
    await http
      .post('/v1/users')
      .send({ ...credentials, displayName: 'Again' })
      .expect(409);

    const signedIn = (
      await http.post('/v1/auth/sessions').send(credentials).expect(201)
    ).body as TokenPair;
    const bearer = (pair: TokenPair) => ({
      Authorization: `Bearer ${pair.accessToken}`,
    });
    await http.get('/v1/notes').expect(401);
    await http.get('/v1/notes').set(bearer(signedIn)).expect(200);

    const refreshed = (
      await http
        .post('/v1/auth/sessions/refresh')
        .send({ refreshToken: signedIn.refreshToken })
        .expect(200)
    ).body as TokenPair;
    expect(refreshed.refreshToken).not.toBe(signedIn.refreshToken);
    const me = await http
      .get('/v1/users/me')
      .set(bearer(refreshed))
      .expect(200);
    expect(me.body).toMatchObject({ email: credentials.email, roles: [] });

    await http
      .post('/v1/auth/sessions/revoke')
      .send({ refreshToken: refreshed.refreshToken })
      .expect(204);
    const rejected = await http
      .post('/v1/auth/sessions/refresh')
      .send({ refreshToken: refreshed.refreshToken })
      .expect(401);
    expect(rejected.body).toMatchObject({ code: 'REFRESH_TOKEN_INVALID' });
    // Documented trade-off: an access token stays valid until it expires (15 minutes at most).
    await http.get('/v1/users/me').set(bearer(refreshed)).expect(200);
  });
});
