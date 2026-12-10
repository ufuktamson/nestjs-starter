import { registerAs } from '@nestjs/config';
import { IsBoolean } from 'class-validator';

import { boolean, validateConfig } from '../../core/config/parse-env.js';

class UsersEnv {
  @IsBoolean({ message: 'REGISTRATION_ENABLED must be true or false' })
  registrationEnabled!: boolean;
}

export type UsersConfig = UsersEnv;

function loadUsersConfig(env: NodeJS.ProcessEnv): UsersConfig {
  return validateConfig('users', UsersEnv, {
    registrationEnabled: boolean(env.REGISTRATION_ENABLED, true) as boolean,
  });
}

export const usersConfig = registerAs('users', (): UsersConfig =>
  loadUsersConfig(process.env),
);
