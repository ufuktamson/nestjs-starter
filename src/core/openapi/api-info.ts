/** API identity. `npm run init` writes the project's values here. */
export const API_INFO = {
  title: 'Tamson NestJS Starter API',
  description:
    'REST API generated from the code. Errors use RFC 9457 Problem Details with a stable `code`.',
  version: '1.0.0',
} as const;

/**
 * Base URL of Problem Details `type` URIs (`<base>/<code>`); `PROBLEM_TYPE_BASE_URL` overrides it.
 * Without one, `type` is `about:blank`.
 */
export const PROBLEM_TYPE_BASE_URL: string | undefined = undefined;
