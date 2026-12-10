import { createHash, randomBytes } from 'node:crypto';

/** An opaque refresh token: 256 bits from the CSPRNG, base64url encoded (security.md). */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Only this hash is stored, so a database leak does not reveal usable tokens. */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
