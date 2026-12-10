import { describe, expect, it } from 'vitest';

import { passwordPolicyErrors } from './password-policy.js';

describe('passwordPolicyErrors', () => {
  it('accepts 12 to 128 characters without composition rules', () => {
    expect(passwordPolicyErrors('a'.repeat(11) + 'b')).toEqual([]);
    expect(passwordPolicyErrors('é'.repeat(128))).toEqual([]);
  });

  it('rejects lengths outside 12 to 128', () => {
    expect(passwordPolicyErrors('a'.repeat(11))).toMatchObject([
      { field: 'password', code: 'length' },
    ]);
    expect(passwordPolicyErrors('a'.repeat(129), 'newPassword')).toMatchObject([
      { field: 'newPassword', code: 'length' },
    ]);
  });

  it('rejects common passwords regardless of case and spaces', () => {
    expect(passwordPolicyErrors('Password 1234')).toMatchObject([
      { code: 'commonPassword' },
    ]);
    expect(passwordPolicyErrors('correct horse battery staple')).toHaveLength(
      1,
    );
  });
});
