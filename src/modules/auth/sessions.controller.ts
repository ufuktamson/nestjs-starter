import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiNoContentResponse,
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
import {
  ChangePasswordDto,
  CreateSessionDto,
  RefreshTokenDto,
  TokenPairDto,
} from './dto/session.dto.js';
import { SessionsService } from './sessions.service.js';

const ROTATION =
  'Rotation is atomic: of several concurrent requests with the same token exactly one succeeds. A token rotated less than REFRESH_REUSE_GRACE_SECONDS ago (default 10) returns REFRESH_TOKEN_SUPERSEDED and changes nothing. A rotated token presented later returns REFRESH_TOKEN_REUSED and revokes the whole token family.';

@ApiTags('auth')
@Controller('auth')
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Post('sessions')
  @Public()
  @Throttle({ default: { limit: 10, ttl: seconds(60) } })
  @ApiOperation({ summary: 'Sign in with email and password' })
  @ApiCreatedResponse({ type: TokenPairDto, description: 'Signed in' })
  @ApiProblem(401, 'Invalid email or password', ['INVALID_CREDENTIALS'])
  @ApiProblem(422, 'Invalid request body', ['VALIDATION_ERROR'])
  @ApiProblem(429, 'Rate limited', ['RATE_LIMITED'])
  createSession(@Body() body: CreateSessionDto): Promise<TokenPairDto> {
    return this.sessions.signIn(body.email, body.password, body.deviceName);
  }

  @Post('sessions/refresh')
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: 30, ttl: seconds(60) } })
  @ApiOperation({
    summary: 'Rotate the refresh token and issue a new token pair',
    description: ROTATION,
  })
  @ApiOkResponse({ type: TokenPairDto, description: 'Rotated token pair' })
  @ApiProblem(401, 'Refresh token rejected', [
    'REFRESH_TOKEN_INVALID',
    'REFRESH_TOKEN_SUPERSEDED',
    'REFRESH_TOKEN_REUSED',
  ])
  @ApiProblem(422, 'Invalid request body', ['VALIDATION_ERROR'])
  @ApiProblem(429, 'Rate limited', ['RATE_LIMITED'])
  refreshSession(@Body() body: RefreshTokenDto): Promise<TokenPairDto> {
    return this.sessions.refresh(body.refreshToken);
  }

  @Post('sessions/revoke')
  @Public()
  @HttpCode(204)
  @ApiOperation({
    summary: 'Sign out: revoke the token family',
    description:
      'Idempotent: also 204 when the token is unknown, expired or already revoked.',
  })
  @ApiNoContentResponse({ description: 'Revoked' })
  @ApiProblem(422, 'Invalid request body', ['VALIDATION_ERROR'])
  revokeSession(@Body() body: RefreshTokenDto): Promise<void> {
    return this.sessions.revoke(body.refreshToken);
  }

  @Post('password')
  @HttpCode(204)
  @Throttle({ default: { limit: 5, ttl: seconds(60) } })
  @ApiOperation({
    summary: 'Change the password',
    description:
      'Revokes every session of the user, including the current one; sign in again afterwards.',
  })
  @ApiNoContentResponse({
    description: 'Password changed; all sessions revoked',
  })
  @ApiProblem(401, 'Invalid access token or current password', [
    'ACCESS_TOKEN_INVALID',
    'INVALID_CREDENTIALS',
  ])
  @ApiProblem(422, 'Invalid request body', ['VALIDATION_ERROR'])
  @ApiProblem(429, 'Rate limited', ['RATE_LIMITED'])
  changePassword(
    @CurrentPrincipal() principal: Principal,
    @Body() body: ChangePasswordDto,
  ): Promise<void> {
    return this.sessions.changePassword(
      principal.userId,
      body.currentPassword,
      body.newPassword,
    );
  }
}
