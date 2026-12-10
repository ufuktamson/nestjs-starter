import assert from 'node:assert/strict';
import { test } from 'node:test';

import { isAllowed } from './lint-boundaries.mjs';

const p = (path) => path.split('/');

test('core stays independent of modules, integrations and the root', () => {
  assert.equal(
    isAllowed(p('core/http/x.ts'), p('core/config/core.config.ts')),
    true,
  );
  assert.equal(
    isAllowed(p('core/http/x.ts'), p('modules/users/index.ts')),
    false,
  );
  assert.equal(
    isAllowed(p('core/http/x.ts'), p('integrations/redis/index.ts')),
    false,
  );
  assert.equal(isAllowed(p('core/http/x.ts'), p('app.module.ts')), false);
  assert.equal(
    isAllowed(
      p('core/database/prisma.service.ts'),
      p('generated/prisma/client.ts'),
    ),
    true,
  );
});

test('modules use other modules only through their index and never integrations', () => {
  assert.equal(
    isAllowed(p('modules/auth/a.ts'), p('modules/auth/dto/b.ts')),
    true,
  );
  assert.equal(
    isAllowed(p('modules/auth/a.ts'), p('modules/users/index.js')),
    true,
  );
  assert.equal(
    isAllowed(p('modules/auth/a.ts'), p('modules/users/users.service.js')),
    false,
  );
  assert.equal(isAllowed(p('modules/auth/a.ts'), p('modules/users')), false);
  assert.equal(
    isAllowed(p('modules/notes/a.ts'), p('integrations/redis/index.ts')),
    false,
  );
  assert.equal(isAllowed(p('modules/notes/a.ts'), p('main.ts')), false);
});

test('integrations may use modules and each other through their index', () => {
  assert.equal(
    isAllowed(p('integrations/queue/a.ts'), p('modules/notes/index.js')),
    true,
  );
  assert.equal(
    isAllowed(
      p('integrations/queue/a.ts'),
      p('modules/notes/notes.service.js'),
    ),
    false,
  );
  assert.equal(
    isAllowed(p('integrations/queue/a.ts'), p('integrations/redis/index.js')),
    true,
  );
  assert.equal(
    isAllowed(
      p('integrations/queue/a.ts'),
      p('integrations/redis/redis.client.js'),
    ),
    false,
  );
});

test('the composition root reaches modules through their index', () => {
  assert.equal(isAllowed(p('app.module.ts'), p('modules/auth/index.js')), true);
  assert.equal(
    isAllowed(p('app.module.ts'), p('modules/auth/auth.module.js')),
    false,
  );
  assert.equal(isAllowed(p('cli/openapi.ts'), p('openapi.ts')), true);
  assert.equal(
    isAllowed(p('instrument.ts'), p('integrations/telemetry/register.js')),
    true,
  );
  assert.equal(
    isAllowed(p('modules/notes/a.ts'), p('integrations/telemetry/register.js')),
    false,
  );
  assert.equal(
    isAllowed(
      p('integrations/queue/a.ts'),
      p('integrations/telemetry/register.js'),
    ),
    false,
  );
});
