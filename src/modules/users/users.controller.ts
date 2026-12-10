import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { seconds, Throttle } from '@nestjs/throttler';

import {
  CurrentPrincipal,
  Public,
  type Principal,
} from '../../core/http/principal.js';
import { ApiProblem } from '../../core/openapi/api-problem.decorator.js';
import { CurrentUserDto, RegisterUserDto } from './dto/user.dto.js';
import { UsersService } from './users.service.js';

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Post()
  @Public()
  @Throttle({ default: { limit: 5, ttl: seconds(60) } })
  @ApiOperation({
    summary: 'Create an account',
    description:
      'May be disabled per project (invite-only systems). Clients hide registration when it returns 404.',
  })
  @ApiCreatedResponse({ type: CurrentUserDto, description: 'Account created' })
  @ApiNotFoundResponse({
    description: 'Registration is disabled on this server',
  })
  @ApiProblem(409, 'Email already registered', ['EMAIL_TAKEN'])
  @ApiProblem(422, 'Invalid request body', ['VALIDATION_ERROR'])
  @ApiProblem(429, 'Rate limited', ['RATE_LIMITED'])
  registerUser(@Body() body: RegisterUserDto): Promise<CurrentUserDto> {
    return this.users.register(body);
  }

  @Get('me')
  @ApiOperation({ summary: 'The signed-in user' })
  @ApiOkResponse({ type: CurrentUserDto })
  @ApiProblem(401, 'Missing, invalid or expired access token', [
    'ACCESS_TOKEN_INVALID',
  ])
  getCurrentUser(
    @CurrentPrincipal() principal: Principal,
  ): Promise<CurrentUserDto> {
    return this.users.current(principal.userId);
  }
}
