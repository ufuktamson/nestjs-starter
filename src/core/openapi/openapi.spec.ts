import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

it('documents rate limits on every throttled route, with the retry header', () => {
  const { paths } = JSON.parse(
    readFileSync(new URL('../../../openapi.json', import.meta.url), 'utf8'),
  ) as {
    paths: Record<
      string,
      Record<string, { responses: Record<string, unknown> }>
    >;
  };
  for (const [path, methods] of Object.entries(paths)) {
    for (const { responses } of Object.values(methods)) {
      if (path.startsWith('/health/')) expect(responses['429']).toBeUndefined();
      else
        expect(responses['429'], path).toMatchObject({
          headers: { 'Retry-After': { schema: { type: 'integer' } } },
          content: {
            'application/problem+json': {
              examples: { RATE_LIMITED: { value: { code: 'RATE_LIMITED' } } },
            },
          },
        });
    }
  }
});
