import { createServer, type Server } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  freePort,
  GRACEFUL_STOP,
  productionEnv,
  startServer,
} from '../support/server.js';

interface Span {
  name: string;
  kind: number;
}
interface ExportRequest {
  resourceSpans: {
    resource: {
      attributes: { key: string; value: { stringValue?: string } }[];
    };
    scopeSpans: { scope: { name: string }; spans: Span[] }[];
  }[];
}

/** A local OTLP/HTTP receiver: no collector or hosted service is involved. */
describe('telemetry', () => {
  const received: ExportRequest[] = [];
  let receiver: Server;
  let endpoint: string;

  beforeAll(async () => {
    receiver = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString()));
      request.on('end', () => {
        if (request.url === '/v1/traces')
          received.push(JSON.parse(body) as ExportRequest);
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('{}');
      });
    });
    const port = await freePort();
    await new Promise<void>((resolve) =>
      receiver.listen(port, '127.0.0.1', resolve),
    );
    endpoint = `http://127.0.0.1:${String(port)}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => receiver.close(resolve));
  });

  it('exports HTTP, Express and database spans to the OTLP endpoint', async () => {
    const server = await startServer({
      ...productionEnv(),
      DATABASE_URL: process.env.DATABASE_URL ?? '',
      REDIS_URL: process.env.REDIS_URL ?? '', // @module redis
      OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
      OTEL_SERVICE_NAME: 'starter-e2e',
    });
    expect((await fetch(`${server.url}/health/ready`)).status).toBe(200);
    // Shutdown flushes the batch span processor.
    expect(await server.stop()).toEqual(GRACEFUL_STOP);

    const resources = received.flatMap((request) => request.resourceSpans);
    expect(resources.length).toBeGreaterThan(0);
    const serviceNames = resources.flatMap((resource) =>
      resource.resource.attributes
        .filter((attribute) => attribute.key === 'service.name')
        .map((attribute) => attribute.value.stringValue),
    );
    expect(new Set(serviceNames)).toEqual(new Set(['starter-e2e']));

    const scopes = new Set(
      resources.flatMap((resource) =>
        resource.scopeSpans.map((scope) => scope.scope.name),
      ),
    );
    expect(scopes).toContain('@opentelemetry/instrumentation-http');
    expect(scopes).toContain('@opentelemetry/instrumentation-express');
    expect(
      [...scopes].some(
        (name) =>
          name.includes('prisma') || name.includes('instrumentation-pg'),
      ),
    ).toBe(true);
    const spans = resources.flatMap((resource) =>
      resource.scopeSpans.flatMap((scope) => scope.spans),
    );
    expect(spans.some((span) => span.name.startsWith('GET'))).toBe(true);
  });
});
