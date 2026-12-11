import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import {
  ApiExtension,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  HealthCheck,
  HealthCheckService,
  HealthIndicatorService,
  type HealthIndicatorResult,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';

import { AppException } from '../http/app-exception.js';
import { Public } from '../http/principal.js';
import { THROTTLE_EXEMPT } from '../openapi/openapi.js';
import { ReadinessRegistry } from './readiness-registry.js';

@ApiTags('health')
@Public()
@SkipThrottle()
@ApiExtension(THROTTLE_EXEMPT, true)
@Controller({ path: 'health', version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly indicators: HealthIndicatorService,
    private readonly registry: ReadinessRegistry,
  ) {}

  @Get('live')
  @HealthCheck()
  @ApiOperation({
    operationId: 'getLiveness',
    summary: 'The process is running',
  })
  @ApiOkResponse({ description: 'Alive' })
  live() {
    return this.health.check([]);
  }

  @Get('ready')
  @ApiOperation({
    operationId: 'getReadiness',
    summary: 'Every dependency is reachable',
  })
  @ApiOkResponse({ description: 'Ready' })
  @ApiServiceUnavailableResponse({
    description:
      'A dependency is unreachable (Problem Details, code NOT_READY)',
  })
  async ready() {
    const failing = await this.registry.failing();
    if (failing.length > 0) {
      throw new AppException(503, 'NOT_READY', 'Service not ready', {
        detail: `Unavailable: ${failing.join(', ')}`,
      });
    }
    const up = this.registry
      .names()
      .map((name): HealthIndicatorResult => this.indicators.check(name).up());
    return {
      status: 'ok',
      info: Object.assign({}, ...up) as HealthIndicatorResult,
    };
  }
}
