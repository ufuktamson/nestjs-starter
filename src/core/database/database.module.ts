import { Global, Module, type OnModuleInit } from '@nestjs/common';

import { ReadinessRegistry } from '../health/readiness-registry.js';
import { PrismaService } from './prisma.service.js';

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class DatabaseModule implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly readiness: ReadinessRegistry,
  ) {}

  onModuleInit(): void {
    this.readiness.register('database', () => this.prisma.$queryRaw`SELECT 1`);
  }
}
