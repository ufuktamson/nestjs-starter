import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { RolesResolver } from '../../core/http/principal.js';
import { AuthModule } from '../auth/index.js';
import { UsersModule } from '../users/index.js';
import { AdminController } from './admin.controller.js';
import { PermissionsGuard } from './permissions.guard.js';
import { RolesService } from './roles.service.js';

/** Global so that `RolesResolver` reaches the users and auth modules without them importing rbac. */
@Global()
@Module({
  imports: [UsersModule, AuthModule],
  controllers: [AdminController],
  providers: [
    RolesService,
    { provide: RolesResolver, useExisting: RolesService },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
  exports: [RolesResolver],
})
export class RbacModule {}
