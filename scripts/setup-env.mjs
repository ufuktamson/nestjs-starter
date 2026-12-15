#!/usr/bin/env node
// Prepares local development. Creates .env from .env.example with generated secrets (a database
// password, and the token secret of the auth module) and free ports, then checks the setup:
// Node.js version, required values and whether the API port is free. It never overwrites an
// existing .env and never prints a secret. .env is ignored by Git; production configuration is
// unaffected (production still refuses development defaults).
//
//   npm run setup              create .env if it is missing, then check
//   npm run setup -- --check   check only (runs automatically before npm run start:dev)
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { parseEnv as parseNodeEnv } from 'node:util';
import { fileURLToPath } from 'node:url';

/** The API's local port: Next.js uses 3000 and the auth stub 4010. */
export const LOCAL_API_PORT = 4000;
const PLACEHOLDER_PASSWORD = 'change-me-to-a-long-random-value';

/** Reads KEY=value lines (comments and inline comments ignored). */
export function parseEnv(text) {
  const values = new Map();
  for (const line of text.split('\n')) {
    const match = /^([A-Z0-9_]+)=([^\s#]*)/.exec(line.trim());
    if (match) values.set(match[1], match[2]);
  }
  return values;
}

/** Sets KEY=value on its existing or commented-out line, keeping an inline comment. */
export function setEnvValue(text, key, value) {
  const line = new RegExp(`^#?\\s*${key}=[^\\s#]*(\\s+#.*)?$`, 'm');
  // A key the example lacks belongs to a module the project does not have: leave it out.
  return text.replace(line, (_, comment = '') => `${key}=${value}${comment}`);
}

function canListen(port, host) {
  return new Promise((resolve) => {
    const server = createServer();
    // A host without that address family (no IPv6) cannot conflict.
    server.once('error', (error) =>
      resolve(['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(error.code)),
    );
    server.listen({ port, host, exclusive: true }, () =>
      server.close(() => resolve(true)),
    );
  });
}

/** True when nothing listens on the port, locally or on every interface (as Docker publishes). */
export async function isPortFree(port) {
  for (const host of ['127.0.0.1', '0.0.0.0', '::']) {
    if (!(await canListen(port, host))) return false;
  }
  return true;
}

export async function freePort(
  preferred,
  { isFree = isPortFree, attempts = 50 } = {},
) {
  for (let port = preferred; port < preferred + attempts; port += 1) {
    if (await isFree(port)) return port;
  }
  throw new Error(
    `No free port between ${preferred} and ${preferred + attempts - 1}`,
  );
}

/**
 * Builds .env from .env.example: random secrets, the local API port, and the next free port for
 * PostgreSQL and Redis when their default port is taken. Returns the text and what was decided.
 */
export async function createEnv(
  example,
  { random = randomBytes, isFree = isPortFree } = {},
) {
  let text = example;
  const notes = [];
  const password = random(24).toString('hex');
  text = text.replaceAll(PLACEHOLDER_PASSWORD, password);
  // @module auth:start
  text = setEnvValue(
    text,
    'JWT_ACCESS_SECRET',
    random(32).toString('base64url'),
  );
  // @module auth:end
  const apiPort = await freePort(LOCAL_API_PORT, { isFree });
  text = setEnvValue(text, 'PORT', String(apiPort));
  text = setEnvValue(text, 'API_PORT', String(apiPort));
  if (apiPort !== LOCAL_API_PORT)
    notes.push(`Port ${LOCAL_API_PORT} is in use: the API uses ${apiPort}.`);
  const services = [['POSTGRES_PORT', 5432, 'DATABASE_URL', 'PostgreSQL']];
  // @module redis:start
  services.push(['REDIS_PORT', 6379, 'REDIS_URL', 'Redis']);
  // @module redis:end
  for (const [key, standard, urlKey, name] of services) {
    if (!new RegExp(`^#?\\s*${key}=`, 'm').test(text)) continue;
    const port = await freePort(standard, { isFree });
    if (port === standard) continue;
    text = setEnvValue(text, key, String(port));
    text = text.replace(
      new RegExp(`^(${urlKey}=\\S*?127\\.0\\.0\\.1:)${standard}\\b`, 'm'),
      `$1${port}`,
    );
    notes.push(
      `Port ${standard} is in use (another ${name}?): this project's ${name} uses ${port}.`,
    );
  }
  const header =
    '# Created by `npm run setup` for local development. The secrets are random and local:\n' +
    '# never commit this file or reuse them in production.\n\n';
  return { text: `${header}${text}`, notes, apiPort };
}

/** Node.js version required by .nvmrc (same major, at least that version). */
export function nodeVersionProblem(required, actual = process.versions.node) {
  const want = required.trim().replace(/^v/, '').split('.').map(Number);
  const have = actual.split('.').map(Number);
  const older =
    have[1] < want[1] ||
    (have[1] === want[1] && (have[2] ?? 0) < (want[2] ?? 0));
  if (have[0] === want[0] && !older) return undefined;
  return (
    `Node.js ${required.trim()} is required (from .nvmrc); this is ${actual}. ` +
    'Switch with "nvm install && nvm use" (or "fnm use", or Volta), then run the command again.'
  );
}

/** Problems that stop the API from starting locally, each with the fix. */
export async function checkSetup(
  root,
  { isFree = isPortFree, nodeVersion } = {},
) {
  const problems = [];
  const nvmrc = path.join(root, '.nvmrc');
  if (existsSync(nvmrc)) {
    const issue = nodeVersionProblem(readFileSync(nvmrc, 'utf8'), nodeVersion);
    if (issue) problems.push(issue);
  }
  const envFile = path.join(root, '.env');
  if (!existsSync(envFile)) {
    problems.push(
      '.env is missing. Run "npm run setup" to create it with local secrets.',
    );
    return problems;
  }
  const env = parseEnv(readFileSync(envFile, 'utf8'));
  // @module auth:start
  if (!env.get('JWT_ACCESS_SECRET')) {
    problems.push(
      'JWT_ACCESS_SECRET in .env is empty. Delete .env and run "npm run setup", or set it to ' +
        "the output of: node -e \"console.log(require('node:crypto').randomBytes(32).toString('base64url'))\"",
    );
  }
  // @module auth:end
  const port = Number(env.get('PORT') ?? 3000);
  if (!(await isFree(port))) {
    const suggestion = await freePort(port + 1, { isFree });
    problems.push(
      `Port ${port} is already in use, so the API cannot start. Stop the other process ` +
        `(find it with: lsof -nP -iTCP:${port} -sTCP:LISTEN) or set PORT=${suggestion} in .env.`,
    );
  }
  return problems;
}

// Only the generated local Compose database is eligible for unattended migrations.
export function localServices(text, env = process.env) {
  const file = parseNodeEnv(text);
  // Reject ambiguous declarations, including quoted or exported production overrides.
  const modes = text
    .split(/\r?\n/)
    .filter((line) => /^\s*(?:export\s+)?NODE_ENV\s*=/.test(line));
  if (
    modes.length > 1 ||
    (modes.length && file.NODE_ENV !== 'development') ||
    (file.NODE_ENV !== undefined && file.NODE_ENV !== 'development')
  )
    return undefined;
  const values = new Map(Object.entries(file));
  const port = values.get('POSTGRES_PORT') ?? '5432';
  const password = values.get('POSTGRES_PASSWORD');
  const database = values.get('POSTGRES_DB');
  const url = `postgresql://app:${password}@127.0.0.1:${port}/${database}`;
  if (
    !text.startsWith('# Created by `npm run setup`') ||
    (env.NODE_ENV !== undefined && env.NODE_ENV !== 'development') ||
    values.get('POSTGRES_USER') !== 'app' ||
    !/^[a-f0-9]{48}$/.test(password ?? '') ||
    !/^\w+$/.test(database ?? '') ||
    !/^\d+$/.test(port) ||
    values.get('DATABASE_URL') !== url ||
    [
      'DATABASE_URL',
      'POSTGRES_USER',
      'POSTGRES_DB',
      'POSTGRES_PASSWORD',
      'POSTGRES_PORT',
      'PORT',
      'COMPOSE_FILE',
      'DOCKER_HOST',
      'DOCKER_CONTEXT',
    ].some((key) => env[key] !== undefined && env[key] !== values.get(key))
  )
    return undefined;
  const services = ['postgres'];
  // @module redis:start
  if (
    values.get('REDIS_URL') ===
    'redis://127.0.0.1:' + (values.get('REDIS_PORT') ?? '6379') + '/0'
  )
    services.push('redis');
  // @module redis:end
  return services;
}

function startLocal(text) {
  const services = localServices(text);
  if (!services) {
    console.error(
      'Custom environment detected. Start your database, review migrations and use npm run start:dev.',
    );
    return 1;
  }
  const docker = spawnSync(
    'docker',
    ['compose', '-f', 'compose.yaml', 'up', '--detach', '--wait', ...services],
    { stdio: 'inherit' },
  );
  if (docker.status !== 0) {
    console.error(
      'Start Docker with Compose v2, check for occupied service ports, then retry npm run dev.',
    );
    return 1;
  }
  const values = new Map(Object.entries(parseNodeEnv(text)));
  const migrate = spawnSync(
    process.execPath,
    [process.env.npm_execpath, 'run', 'db:migrate'],
    {
      stdio: 'inherit',
      env: { ...process.env, DATABASE_URL: values.get('DATABASE_URL') },
    },
  );
  if (migrate.status !== 0) {
    console.error(
      'Check docker compose ps and the migration error above, then retry npm run dev.',
    );
    return 1;
  }
  console.log(`Local API docs: http://127.0.0.1:${values.get('PORT')}/docs`);
  return 0;
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const checkOnly = process.argv.includes('--check');
  const envFile = path.join(root, '.env');
  if (!checkOnly) {
    if (existsSync(envFile)) {
      console.log('✔ .env already exists; it was left unchanged.');
    } else {
      const example = readFileSync(path.join(root, '.env.example'), 'utf8');
      const { text, notes, apiPort } = await createEnv(example);
      writeFileSync(envFile, text, { flag: 'wx', mode: 0o600 });
      console.log(
        `✔ Created .env with generated local secrets (never commit it). API port: ${apiPort}.`,
      );
      for (const line of notes) console.log(`  ${line}`);
    }
  }
  const problems = await checkSetup(root);
  for (const problem of problems) console.error(`✖ ${problem}`);
  if (!problems.length && process.argv.includes('--dev'))
    return startLocal(readFileSync(envFile, 'utf8'));
  if (problems.length === 0 && !checkOnly)
    console.log('✔ Local setup looks good.');
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = await main();
