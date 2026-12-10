import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApp, httpClient, resetDatabase } from '../support/app.js';
import { requestHeaders } from '../support/session.js';

/** The core journey, in every profile: health, documentation and the example domain. */
describe('notes journey', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
    await resetDatabase(app);
  });
  afterAll(async () => {
    await app.close();
  });

  it('checks health, reads the API description and manages notes', async () => {
    const http = httpClient(app);
    const headers = await requestHeaders(app);
    await http.get('/health/ready').expect(200);
    const document = await http.get('/docs/openapi.json').expect(200);
    expect(Object.keys((document.body as { paths: object }).paths)).toContain(
      '/v1/notes',
    );

    const created = await http
      .post('/v1/notes')
      .set(headers)
      .send({ title: 'Plan the week', body: 'Monday: review' })
      .expect(201);
    const location = created.headers.location ?? '';
    await http.get(location).set(headers).expect(200);
    await http
      .patch(location)
      .set(headers)
      .send({ body: 'Monday: review, Tuesday: ship' })
      .expect(200);
    const list = await http.get('/v1/notes').set(headers).expect(200);
    expect(list.body).toMatchObject({
      data: [{ title: 'Plan the week', body: 'Monday: review, Tuesday: ship' }],
      nextCursor: null,
    });
    await http.delete(location).set(headers).expect(204);
    await http.get(location).set(headers).expect(404);
  });
});
