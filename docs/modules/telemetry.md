# Module: telemetry

OpenTelemetry traces. Owns `src/integrations/telemetry/`, the `src/instrument.ts` registration line and the `@opentelemetry/*`, `@prisma/instrumentation` and `import-in-the-middle` packages.

- `src/instrument.ts` is preloaded with `node --import` (the `start` script and the image do this) so that modules are instrumented as they load. It registers `import-in-the-middle`'s synchronous hooks and starts the Node SDK.
- Instrumented: incoming and outgoing HTTP, Express, `pg` and Prisma queries. File system, DNS and raw socket spans are disabled as noise.
- ioredis commands are instrumented too. <!-- @module redis -->
- Export: OTLP over HTTP/JSON to `${OTEL_EXPORTER_OTLP_ENDPOINT}/v1/traces`, batched; flushed on shutdown. Service name: `OTEL_SERVICE_NAME` (default `nestjs-starter`).
- Without `OTEL_EXPORTER_OTLP_ENDPOINT` nothing is loaded and there is no overhead.

Test: `test/e2e/telemetry.e2e-spec.ts` starts the built server with a local OTLP receiver and checks HTTP, Express and database spans and the service name.
