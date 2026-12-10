import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { usersConfig } from './config.js';
import { PasswordHasher } from './password-hasher.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

@Module({
  imports: [ConfigModule.forFeature(usersConfig)],
  controllers: [UsersController],
  providers: [UsersService, PasswordHasher],
  exports: [UsersService],
})
export class UsersModule {}
