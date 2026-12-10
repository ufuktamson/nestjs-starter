import { IsOptional, Matches } from 'class-validator';

import { optional, validateConfig } from '../../core/config/parse-env.js';

class TelemetryEnv {
  @IsOptional()
  @Matches(/^https?:\/\/[^\s?#]+$/, {
    message: 'OTEL_EXPORTER_OTLP_ENDPOINT must be an http(s) URL',
  })
  endpoint?: string | undefined;
  @Matches(/^[\w.-]{1,100}$/, {
    message:
      'OTEL_SERVICE_NAME must be 1-100 letters, digits, dots, dashes or underscores',
  })
  serviceName!: string;
}

export type TelemetryConfig = TelemetryEnv;

/** Read before Nest starts (preloaded with --import). Without an endpoint, telemetry stays off. */
export function loadTelemetryConfig(env: NodeJS.ProcessEnv): TelemetryConfig {
  return validateConfig('telemetry', TelemetryEnv, {
    endpoint: optional(env.OTEL_EXPORTER_OTLP_ENDPOINT),
    serviceName: optional(env.OTEL_SERVICE_NAME) ?? 'nestjs-starter',
  });
}
