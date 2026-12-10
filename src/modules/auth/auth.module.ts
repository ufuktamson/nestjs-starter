import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';

import { UsersModule } from '../users/index.js';
import { AccessTokenGuard } from './access-token.guard.js';
import { AccessTokenService } from './access-token.service.js';
import { authConfig } from './config.js';
import { SessionsController } from './sessions.controller.js';
import { SessionsService } from './sessions.service.js';

@Module({
  imports: [
    ConfigModule.forFeature(authConfig),
    JwtModule.register({}),
    UsersModule,
  ],
  controllers: [SessionsController],
  providers: [
    AccessTokenService,
    SessionsService,
    { provide: APP_GUARD, useClass: AccessTokenGuard },
  ],
  exports: [SessionsService],
})
export class AuthModule {}
