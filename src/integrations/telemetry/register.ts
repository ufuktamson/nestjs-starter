import { loadTelemetryConfig } from './config.js';
import { startTelemetry } from './sdk.js';

const config = loadTelemetryConfig(process.env);
if (config.endpoint !== undefined)
  startTelemetry({
    serviceName: config.serviceName,
    endpoint: config.endpoint,
  });
