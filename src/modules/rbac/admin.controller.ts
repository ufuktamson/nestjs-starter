import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { AppException } from '../../core/http/app-exception.js';
import { CursorPageQuery } from '../../core/http/pagination.js';
import { CurrentPrincipal, type Principal } from '../../core/http/principal.js';
import { ApiProblem } from '../../core/openapi/api-problem.decorator.js';
import { SessionsService } from '../auth/index.js';
import { UsersService } from '../users/index.js';
import { SetRolesDto, UserIdParams, UserPageDto } from './dto/admin.dto.js';
import { RequirePermissions } from './permissions.js';
import { RolesService } from './roles.service.js';

const DEFAULT_PAGE_SIZE = 20;

@ApiTags('rbac')
@ApiProblem(401, 'Missing, invalid or expired access token', [
  'ACCESS_TOKEN_INVALID',
])
@ApiProblem(403, 'Missing permission', ['FORBIDDEN'])
@Controller('admin/users')
export class AdminController {
  constructor(
    private readonly users: UsersService,
    private readonly roles: RolesService,
    private readonly sessions: SessionsService,
  ) {}

  @Get()
  @RequirePermissions('users:read')
  @ApiOperation({ summary: 'List users (permission users:read)' })
  @ApiOkResponse({ type: UserPageDto })
  @ApiProblem(422, 'Invalid query parameters', ['VALIDATION_ERROR'])
  async listUsers(@Query() query: CursorPageQuery): Promise<UserPageDto> {
    const page = await this.users.list(
      query.limit ?? DEFAULT_PAGE_SIZE,
      query.cursor,
    );
    const roles = await this.roles.rolesForMany(
      page.data.map((user) => user.id),
    );
    return {
      ...page,
      data: page.data.map((user) => ({
        ...user,
        roles: roles.get(user.id) ?? [],
      })),
    };
  }

  @Put(':id/roles')
  @RequirePermissions('users:manage')
  @ApiOperation({
    summary: 'Replace a user’s roles (permission users:manage)',
    description:
      'Roles in access tokens already issued change when they are refreshed (15 minutes at most).',
  })
  @ApiOkResponse({ type: [String], description: 'The roles now assigned' })
  @ApiProblem(404, 'User not found', ['NOT_FOUND'])
  @ApiProblem(422, 'Invalid request', ['VALIDATION_ERROR'])
  async setUserRoles(
    @Param() params: UserIdParams,
    @Body() body: SetRolesDto,
  ): Promise<string[]> {
    if (!(await this.users.exists(params.id)))
      throw new AppException(404, 'NOT_FOUND', 'User not found');
    return this.roles.setRoles(params.id, body.roles);
  }

  @Post(':id/deactivate')
  @HttpCode(204)
  @RequirePermissions('users:manage')
  @ApiOperation({
    summary:
      'Deactivate an account and revoke all of its sessions (permission users:manage)',
  })
  @ApiNoContentResponse({ description: 'Deactivated' })
  @ApiProblem(404, 'User not found', ['NOT_FOUND'])
  @ApiProblem(409, 'An administrator cannot deactivate their own account', [
    'CONFLICT',
  ])
  @ApiProblem(422, 'Invalid user ID', ['VALIDATION_ERROR'])
  async deactivateUser(
    @CurrentPrincipal() principal: Principal,
    @Param() params: UserIdParams,
  ): Promise<void> {
    if (principal.userId === params.id) {
      throw new AppException(
        409,
        'CONFLICT',
        'An administrator cannot deactivate their own account',
      );
    }
    if (!(await this.users.deactivate(params.id)))
      throw new AppException(404, 'NOT_FOUND', 'User not found');
    await this.sessions.revokeAllForUser(params.id, 'deactivated');
  }
}
