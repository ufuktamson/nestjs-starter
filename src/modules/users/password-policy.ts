import type { FieldError } from '../../core/http/app-exception.js';

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/**
 * A small built-in list of common passwords that satisfy the length rule (security.md). Projects
 * with stronger needs check a breached-password service instead.
 */
const COMMON_PASSWORDS = new Set([
  '123456789012',
  '1234567890123',
  '12345678901234',
  '123123123123',
  '111111111111',
  '000000000000',
  'password1234',
  'password12345',
  'password123456',
  'passwordpassword',
  'qwertyuiop12',
  'qwertyuiop123',
  'qwerty123456',
  '1q2w3e4r5t6y',
  'iloveyou1234',
  'letmein12345',
  'welcome12345',
  'administrator',
  'changeme1234',
  'abcdefghijkl',
  'abc123456789',
  'aaaaaaaaaaaa',
  'football1234',
  'baseball1234',
  'sunshine1234',
  'princess1234',
  'starwars1234',
  'trustno1trustno1',
  'correcthorsebatterystaple',
]);

/**
 * Field errors for a new password. DTOs check the length too; this repeats it so that the rule
 * holds for every caller of the service, not only HTTP requests.
 */
export function passwordPolicyErrors(
  password: string,
  field = 'password',
): FieldError[] {
  if (
    password.length < PASSWORD_MIN_LENGTH ||
    password.length > PASSWORD_MAX_LENGTH
  ) {
    return [
      {
        field,
        code: 'length',
        message: `${field} must be ${String(PASSWORD_MIN_LENGTH)} to ${String(PASSWORD_MAX_LENGTH)} characters`,
      },
    ];
  }
  const normalized = password.toLowerCase().replace(/\s+/g, '');
  return COMMON_PASSWORDS.has(normalized)
    ? [{ field, code: 'commonPassword', message: `${field} is too common` }]
    : [];
}
