import { randomUUID } from 'node:crypto';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createTestApp,
  httpClient,
  resetDatabase,
} from '../../../test/support/app.js';
import { requestHeaders } from '../../../test/support/session.js';
import { NotesService } from '../../modules/notes/index.js';
import { NoteReportsController } from './note-reports.controller.js';

describe('note reports through a real Redis queue', () => {
  let app: NestExpressApplication;
  let headers: Record<string, string>;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(async () => {
    await resetDatabase(app);
    headers = await requestHeaders(app);
  });

  it('accepts a report with 202 and completes it in the worker', async () => {
    await app.get(NotesService).create({ title: 'one' });
    await app.get(NotesService).create({ title: 'two' });
    const http = httpClient(app);

    const accepted = await http
      .post('/v1/note-reports')
      .set(headers)
      .expect(202);
    const { id } = accepted.body as { id: string };
    expect(accepted.body).toEqual({ id, status: 'queued' });
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(accepted.headers.location).toBe(`/v1/note-reports/${id}`);

    let report: { status: string; result?: unknown } = { status: 'queued' };
    const deadline = Date.now() + 10_000;
    while (report.status !== 'completed' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      report = (
        await http.get(`/v1/note-reports/${id}`).set(headers).expect(200)
      ).body as typeof report;
    }
    expect(report).toEqual({
      id,
      status: 'completed',
      result: { totalNotes: 2, createdLast7Days: 2 },
    });
  });

  it('never answers completed without the result while jobs finish', async () => {
    // Regression: reading the job before its state returned a stale, empty result when the job
    // completed in between. Tight concurrent polling makes that window likely to be hit.
    await app.get(NotesService).create({ title: 'one' });
    const http = httpClient(app);
    const controller = app.get(NoteReportsController);
    const ids = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const accepted = await http
          .post('/v1/note-reports')
          .set(headers)
          .expect(202);
        return (accepted.body as { id: string }).id;
      }),
    );
    const inconsistent: string[] = [];
    const poll = async (id: string): Promise<void> => {
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        const report = await controller.getNoteReport({ id });
        if (report.status !== 'completed') continue;
        if (report.result?.totalNotes !== 1)
          inconsistent.push(JSON.stringify(report));
        return;
      }
      inconsistent.push(`${id} timed out`);
    };
    await Promise.all(ids.flatMap((id) => [poll(id), poll(id), poll(id)]));
    expect(inconsistent).toEqual([]);
  });

  it('answers 404 for unknown and 422 for malformed report IDs', async () => {
    const http = httpClient(app);
    await http.get(`/v1/note-reports/${randomUUID()}`).set(headers).expect(404);
    await http.get('/v1/note-reports/1').set(headers).expect(422);
  });
});
