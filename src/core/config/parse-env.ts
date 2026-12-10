import { validateSync } from 'class-validator';

/** Raised at startup when the environment does not match a configuration schema. */
export class ConfigValidationError extends Error {
  constructor(
    readonly scope: string,
    readonly problems: string[],
  ) {
    super(
      `Invalid ${scope} configuration:\n${problems.map((line) => `  - ${line}`).join('\n')}`,
    );
    this.name = 'ConfigValidationError';
  }
}

/**
 * Validates an already coerced configuration object against a class-validator schema. Messages
 * name the environment variable and never include its value, because values may be secrets.
 */
export function validateConfig<T extends object>(
  scope: string,
  schema: new () => T,
  values: Partial<T>,
): T {
  const instance = Object.assign(new schema(), values);
  const errors = validateSync(instance, { forbidUnknownValues: true });
  if (errors.length > 0) {
    throw new ConfigValidationError(
      scope,
      errors.map(
        (error) =>
          `${error.property}: ${Object.values(error.constraints ?? {}).join('; ')}`,
      ),
    );
  }
  return instance;
}

/** `undefined` for unset or blank values, so defaults apply. */
export function optional(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
}

/** Integers only; anything else becomes NaN so that validation reports the variable. */
export function integer(value: string | undefined, fallback: number): number {
  const text = optional(value);
  if (text === undefined) return fallback;
  return /^-?\d+$/.test(text) ? Number(text) : Number.NaN;
}

export function boolean(
  value: string | undefined,
  fallback: boolean,
): boolean | string {
  const text = optional(value)?.toLowerCase();
  if (text === undefined) return fallback;
  if (text === 'true') return true;
  if (text === 'false') return false;
  return text;
}

export function list(value: string | undefined): string[] {
  return (optional(value) ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

/** Canonical unpadded base64url that decodes to at least `minBytes` bytes. */
export function isBase64UrlSecret(value: string, minBytes: number): boolean {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return false;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length >= minBytes && bytes.toString('base64url') === value;
}
