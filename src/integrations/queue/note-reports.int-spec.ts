import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';

import { Module } from '@nestjs/common';

import type { NestExpressApplication } from '@nestjs/platform-express';
import type { OpenAPIObject } from '@nestjs/swagger';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createTestApp,
  httpClient,
  resetDatabase,
} from '../../../test/support/app.js';
import { requestHeaders } from '../../../test/support/session.js';
import { CoreModule } from '../../core/core.module.js';
import { NotesService } from '../../modules/notes/index.js';
import { redisConfig, type RedisConfig } from '../redis/index.js';
import {
  NoteReportsController,
  type NoteReportDto,
} from './note-reports.controller.js';
import { ReportQueue } from './report-queue.js';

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
      const client = httpClient(app);
      while (Date.now() < deadline) {
        const report = (
          await client.get(`/v1/note-reports/${id}`).set(headers).expect(200)
        ).body as NoteReportDto;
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

  // @module auth:start
  it('returns 404 when another signed-in account polls a report', async () => {
    const other = await requestHeaders(app);
    const http = httpClient(app);
    const response = await http
      .post('/v1/note-reports')
      .set(headers)
      .expect(202);
    const { id } = response.body as { id: string };
    await http.get(`/v1/note-reports/${id}`).set(other).expect(404);
    await http.get(`/v1/note-reports/${id}`).set(headers).expect(200);
  });
  // @module auth:end

  it('documents the Location header and retry response', async () => {
    const document = (
      await httpClient(app).get('/docs/openapi.json').expect(200)
    ).body as OpenAPIObject;
    expect(document.paths['/v1/note-reports']?.post?.responses).toMatchObject({
      '202': {
        headers: {
          Location: { schema: { type: 'string', format: 'uri-reference' } },
        },
      },
      '429': { headers: { 'Retry-After': { schema: { type: 'integer' } } } },
    });
  });

  it('returns 503 on an actual producer outage and recovers without restarting the worker', async () => {
    const target = new URL(app.get<RedisConfig>(redisConfig.KEY).url);
    const upstreamAddress = {
      host: target.hostname,
      port: Number(target.port || 6379),
    };
    let forwarding = true;
    const sockets = new Set<Socket>();
    const proxy = createServer((incoming) => {
      if (!forwarding) {
        incoming.destroy();
        return;
      }
      const upstream = connect(upstreamAddress);
      for (const [socket, peer] of [
        [incoming, upstream],
        [upstream, incoming],
      ] as const) {
        sockets.add(socket);
        socket.on('close', () => {
          sockets.delete(socket);
          peer.destroy();
        });
        socket.on('error', () => socket.destroy());
      }
      incoming.pipe(upstream).pipe(incoming);
    });
    proxy.listen(0, '127.0.0.1');
    await once(proxy, 'listening');
    target.hostname = '127.0.0.1';
    target.port = String((proxy.address() as AddressInfo).port);

    const producer = new ReportQueue({ url: target.href });
    // Only this HTTP producer uses the proxy. The real queue worker stays connected.
    @Module({
      imports: [CoreModule.forRoot({})],
      controllers: [NoteReportsController],
      providers: [{ provide: ReportQueue, useValue: producer }],
    })
    class ReportDemoModule {}

    const demo = await createTestApp({ module: ReportDemoModule });
    try {
      const http = httpClient(demo);
      await expect
        .poll(
          async () =>
            (await http.get(`/v1/note-reports/${randomUUID()}`).timeout(2500))
              .status,
        )
        .toBe(404);
      const original = (await http.post('/v1/note-reports').expect(202))
        .body as NoteReportDto;

      forwarding = false;
      for (const socket of sockets) socket.destroy();
      await http.post('/v1/note-reports').timeout(2500).expect(503);
      await http
        .get(`/v1/note-reports/${original.id}`)
        .timeout(2500)
        .expect(503);

      forwarding = true;
      await expect
        .poll(
          async () =>
            (await http.get(`/v1/note-reports/${original.id}`).timeout(2500))
              .status,
        )
        .toBe(200);
      await http.post('/v1/note-reports').expect(202);
    } finally {
      await demo.close();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => {
        proxy.close(() => {
          resolve();
        });
      });
    }
  });

  it('answers 404 for unknown and 422 for malformed report IDs', async () => {
    const http = httpClient(app);
    await http.get(`/v1/note-reports/${randomUUID()}`).set(headers).expect(404);
    await http.get('/v1/note-reports/1').set(headers).expect(422);
  });
});
