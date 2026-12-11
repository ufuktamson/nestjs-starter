import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createTestApp,
  httpClient,
  ManualClock,
  resetDatabase,
} from '../../../test/support/app.js';
import { requestHeaders } from '../../../test/support/session.js';
import { CacheStore } from '../../core/cache/cache-store.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { NotesService } from './notes.service.js';

interface NoteBody {
  id: string;
  title: string;
  body: string;
}

describe('notes over HTTP against PostgreSQL', () => {
  const clock = new ManualClock();
  let app: NestExpressApplication;
  let headers: Record<string, string>;

  const client = () => {
    const http = httpClient(app);
    return {
      get: (url: string) => http.get(url).set(headers),
      post: (url: string) => http.post(url).set(headers),
      patch: (url: string) => http.patch(url).set(headers),
      delete: (url: string) => http.delete(url).set(headers),
    };
  };

  beforeAll(async () => {
    app = await createTestApp({ clock });
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetDatabase(app);
    headers = await requestHeaders(app);
  });

  it('creates, reads, updates and deletes a note', async () => {
    const http = client();
    const created = await http
      .post('/v1/notes')
      .send({ title: '  Groceries  ', body: 'Milk' })
      .expect(201);
    const note = created.body as NoteBody;
    expect(note).toMatchObject({ title: 'Groceries', body: 'Milk' });
    expect(created.headers.location).toBe(`/v1/notes/${note.id}`);

    await http.get(`/v1/notes/${note.id}`).expect(200, created.body);
    const updated = await http
      .patch(`/v1/notes/${note.id}`)
      .send({ body: 'Oat milk' })
      .expect(200);
    expect(updated.body).toMatchObject({
      title: 'Groceries',
      body: 'Oat milk',
    });

    await http.delete(`/v1/notes/${note.id}`).expect(204);
    const missing = await http.get(`/v1/notes/${note.id}`).expect(404);
    expect(missing.body).toMatchObject({ code: 'NOT_FOUND', status: 404 });
    await http.delete(`/v1/notes/${note.id}`).expect(404);
    await http.patch(`/v1/notes/${note.id}`).send({ title: 'x' }).expect(404);
  });

  it('pages by descending UUIDv7 (newest first) with a cursor', async () => {
    const service = app.get(NotesService);
    const ids: string[] = [];
    for (const title of ['one', 'two', 'three', 'four', 'five']) {
      ids.push((await service.create({ title })).id);
    }
    const http = client();
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query: string = cursor === null ? '' : `&cursor=${cursor}`;
      const page = await http.get(`/v1/notes?limit=2${query}`).expect(200);
      const body = page.body as { data: NoteBody[]; nextCursor: string | null };
      expect(body.data.length).toBeLessThanOrEqual(2);
      seen.push(...body.data.map((note) => note.id));
      cursor = body.nextCursor;
    } while (cursor !== null);
    expect(seen).toEqual([...ids].sort().reverse());
  });

  it('rejects invalid input with field errors', async () => {
    const http = client();
    const response = await http
      .post('/v1/notes')
      .send({ title: '', extra: true })
      .expect(422);
    expect(response.headers['content-type']).toContain(
      'application/problem+json',
    );
    const fields = (
      response.body as { errors: { field: string }[] }
    ).errors.map((error) => error.field);
    expect(fields).toEqual(expect.arrayContaining(['title', 'extra']));
    await http.get('/v1/notes/not-a-uuid').expect(422);
    await http.get('/v1/notes?limit=0').expect(422);
    await http.get('/v1/notes?limit=101').expect(422);
  });

  it('serves reads from the cache and invalidates on writes', async () => {
    const service = app.get(NotesService);
    const store = app.get(CacheStore);
    const prisma = app.get(PrismaService);
    const note = await service.create({ title: 'Cached', body: 'v1' });

    await service.get(note.id);
    expect((await store.read(`notes:${note.id}`, 60)).value).toContain('"v1"');
    // A change behind the service's back is not visible until the entry is invalidated.
    await prisma.note.update({ where: { id: note.id }, data: { body: 'v2' } });
    expect((await service.get(note.id)).body).toBe('v1');

    expect(await service.update(note.id, { body: 'v3' })).toMatchObject({
      body: 'v3',
    });
    expect((await service.get(note.id)).body).toBe('v3');
    await service.remove(note.id);
    expect((await store.read(`notes:${note.id}`, 60)).value).toBeUndefined();
  });

  it('counts notes for the statistics used by reports', async () => {
    const service = app.get(NotesService);
    await app.get(PrismaService).note.create({
      data: {
        title: 'old',
        createdAt: new Date(clock.now().getTime() - 8 * 24 * 60 * 60 * 1000),
      },
    });
    await service.create({ title: 'new' });
    expect(await service.statistics()).toEqual({
      totalNotes: 2,
      createdLast7Days: 1,
    });
  });
});
