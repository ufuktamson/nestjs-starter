import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import {
  checkSetup,
  createEnv,
  localServices,
  freePort,
  isPortFree,
  nodeVersionProblem,
  parseEnv,
  setEnvValue,
} from './setup-env.mjs';

const example = readFileSync(
  path.join(import.meta.dirname, '..', '.env.example'),
  'utf8',
);
const random = (size) => Buffer.alloc(size, 7);
const busy =
  (...ports) =>
  async (port) =>
    !ports.includes(port);
const temps = [];
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});
const project = (env) => {
  const root = mkdtempSync(path.join(tmpdir(), 'setup-env-'));
  temps.push(root);
  writeFileSync(path.join(root, '.nvmrc'), `${process.versions.node}\n`);
  if (env !== undefined) writeFileSync(path.join(root, '.env'), env);
  return root;
};

describe('createEnv', () => {
  it('changes only the keys the example defines (modules already removed)', async () => {
    const lean =
      'PORT=3000\nPOSTGRES_PORT=5432\nDATABASE_URL=postgresql://u:p@127.0.0.1:5432/db\n';
    const { text, notes } = await createEnv(lean, {
      random,
      isFree: busy(4000, 5432, 6379),
    });
    assert.deepEqual(
      [...parseEnv(text).keys()],
      ['PORT', 'POSTGRES_PORT', 'DATABASE_URL'],
    );
    assert.equal(notes.length, 2); // the API port and PostgreSQL only
  });

  it('generates the secrets and moves the API to the local API port', async () => {
    const { text, notes, apiPort } = await createEnv(example, {
      random,
      isFree: busy(),
    });
    const env = parseEnv(text);
    const password = Buffer.alloc(24, 7).toString('hex');
    assert.equal(env.get('POSTGRES_PASSWORD'), password);
    assert.match(
      env.get('DATABASE_URL'),
      new RegExp(`:${password}@127\\.0\\.0\\.1:5432/`),
    );
    assert.doesNotMatch(text, /change-me-to-a-long-random-value/);
    // @module auth:start
    assert.equal(
      env.get('JWT_ACCESS_SECRET'),
      Buffer.alloc(32, 7).toString('base64url'),
    );
    // @module auth:end
    assert.equal(apiPort, 4000);
    assert.equal(env.get('PORT'), '4000');
    assert.equal(env.get('API_PORT'), '4000');
    assert.deepEqual(notes, []);
    assert.match(text, /^# Created by `npm run setup`/);
  });

  it('uses the next free ports when the defaults are taken', async () => {
    const { text, notes } = await createEnv(example, {
      random,
      isFree: busy(4000, 5432, 6379),
    });
    const env = parseEnv(text);
    assert.equal(env.get('PORT'), '4001');
    assert.equal(env.get('POSTGRES_PORT'), '5433');
    assert.match(env.get('DATABASE_URL'), /@127\.0\.0\.1:5433\//);
    // @module redis:start
    assert.equal(env.get('REDIS_PORT'), '6380');
    assert.match(env.get('REDIS_URL'), /127\.0\.0\.1:6380\//);
    // @module redis:end
    assert.ok(notes.some((note) => note.includes('5432')));
  });
});

describe('env helpers', () => {
  it('sets a value on a commented line and keeps the inline comment', () => {
    const text = 'A=1\n# API_PORT=3000      # host port\n';
    assert.equal(
      setEnvValue(text, 'API_PORT', '4000'),
      'A=1\nAPI_PORT=4000      # host port\n',
    );
    assert.equal(setEnvValue('A=1', 'B', '2'), 'A=1'); // unknown keys are left out
    assert.equal(
      setEnvValue('PORT=1\nAPI_PORT=2\n', 'PORT', '9'),
      'PORT=9\nAPI_PORT=2\n',
    );
  });

  it('detects a port in use', async () => {
    const server = createServer();
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
      assert.equal(await isPortFree(port), false);
      assert.equal(await freePort(port, { isFree: busy(port) }), port + 1);
    } finally {
      server.close();
    }
  });

  it('detects a listener on every interface, as Docker publishes ports', async () => {
    const server = createServer();
    await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
    try {
      assert.equal(await isPortFree(server.address().port), false);
    } finally {
      server.close();
    }
  });

  it('explains a Node.js version mismatch', () => {
    assert.equal(nodeVersionProblem('26.15.0', '26.16.1'), undefined);
    assert.match(
      nodeVersionProblem('26.15.0', '24.11.0'),
      /nvm install && nvm use/,
    );
    assert.match(
      nodeVersionProblem('26.15.0', '26.14.9'),
      /26\.15\.0 is required/,
    );
  });
});

describe('checkSetup', () => {
  it('asks for npm run setup when .env is missing', async () => {
    const problems = await checkSetup(project(), { isFree: busy() });
    assert.deepEqual(problems, [
      '.env is missing. Run "npm run setup" to create it with local secrets.',
    ]);
  });

  it('reports a busy port with the fix', async () => {
    const { text } = await createEnv(example, { random, isFree: busy() });
    const problems = await checkSetup(project(text), { isFree: busy(4000) });
    assert.equal(problems.length, 1);
    assert.match(
      problems[0],
      /Port 4000 is already in use.*set PORT=4001 in \.env/,
    );
  });

  // @module auth:start
  it('reports a missing token secret with the fix', async () => {
    const problems = await checkSetup(
      project('PORT=4000\nJWT_ACCESS_SECRET=\n'),
      {
        isFree: busy(),
      },
    );
    assert.match(problems[0], /JWT_ACCESS_SECRET in \.env is empty/);
  });
  // @module auth:end

  it('passes a complete setup', async () => {
    const { text } = await createEnv(example, { random, isFree: busy() });
    assert.deepEqual(await checkSetup(project(text), { isFree: busy() }), []);
  });
});

it('only starts services for the generated development database', async () => {
  const { text } = await createEnv(readFileSync('.env.example', 'utf8'), {
    isFree: async () => true,
  });
  assert.ok(localServices(text, {}).includes('postgres'));
  for (const declaration of [
    'NODE_ENV=production',
    'export NODE_ENV="production"',
    'NODE_ENV=production\nNODE_ENV=development',
    'NODE_ENV=',
    'NODE_ENV=staging',
  ]) {
    for (const env of [{}, { NODE_ENV: 'development' }])
      assert.equal(localServices(text + '\n' + declaration, env), undefined);
  }
  assert.ok(localServices(text + '\nNODE_ENV=development', {}));
  assert.equal(localServices(text, { NODE_ENV: 'production' }), undefined);
  assert.equal(
    localServices(text, { DATABASE_URL: 'postgresql://remote/db' }),
    undefined,
  );
  assert.equal(
    localServices(text.replaceAll('127.0.0.1', 'remote'), {}),
    undefined,
  );
});
