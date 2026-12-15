import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';

import {
  applyMarkers,
  baselineMigrationName,
  deriveProfile,
  findResidue,
  moduleSelectionProblems,
  nextSteps,
  profileModules,
  pruneAllowScripts,
  pruneRenovateRules,
  removeSetupBlocks,
  setApiIdentity,
  setCopyright,
  setPackageMetadata,
  setReadmeTitle,
  toggleModule,
  validModuleSelections,
  verifyStagedIdentity,
  verifyWorkspaceSafety,
} from './init-project.mjs';

const manifest = JSON.parse(readFileSync('starter.modules.json', 'utf8'));
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

describe('applyMarkers', () => {
  const source = [
    "import { A } from './a.js'; // @module a",
    "import { B } from './b.js'; // @module b",
    '  // @module a:start',
    '  a(),',
    '  // @module a:end',
    'REDIS_URL=redis://x # @module b',
    '<!-- @module b:start -->',
    'Docs about b.',
    '<!-- @module b:end -->',
    'core();',
  ].join('\n');

  it('removes lines and blocks of removed modules and strips markers of kept ones', () => {
    assert.equal(
      applyMarkers(source, { removed: ['b'], kept: ['a'] }),
      ["import { A } from './a.js';", '  a(),', 'core();'].join('\n'),
    );
    assert.equal(
      applyMarkers(source, { removed: ['a'], kept: ['b'] }),
      [
        "import { B } from './b.js';",
        'REDIS_URL=redis://x',
        'Docs about b.',
        'core();',
      ].join('\n'),
    );
  });

  it('does not confuse module names that share a prefix', () => {
    assert.equal(
      applyMarkers('x(); // @module authz', { removed: ['auth'] }),
      'x(); // @module authz',
    );
  });

  it('refuses an unterminated block', () => {
    assert.throws(
      () => applyMarkers('// @module a:start\nx', { removed: ['a'] }),
      /Unterminated/,
    );
  });
});

describe('identity and metadata', () => {
  it('writes the API title and problem type base URL', () => {
    const source = readFileSync('src/core/openapi/api-info.ts', 'utf8');
    const written = setApiIdentity(source, {
      displayName: 'Acme API',
      problemTypeBaseUrl: 'https://errors.acme.example',
    });
    assert.match(written, /title: 'Acme API'/);
    assert.match(
      written,
      /PROBLEM_TYPE_BASE_URL: string \| undefined =\s*'https:\/\/errors\.acme\.example';/,
    );
    assert.match(
      setApiIdentity(written, {
        displayName: 'Acme API',
        problemTypeBaseUrl: null,
      }),
      /PROBLEM_TYPE_BASE_URL: string \| undefined = undefined;/,
    );
    assert.throws(() =>
      setApiIdentity('export {}', {
        displayName: 'x',
        problemTypeBaseUrl: null,
      }),
    );
  });

  it('sets package metadata and drops removed modules’ packages', () => {
    const next = setPackageMetadata(
      pkg,
      {
        packageName: 'acme-api',
        description: 'Acme.',
        copyrightHolder: 'Acme Ltd.',
      },
      ['queue', 'redis'],
      manifest,
    );
    assert.equal(next.name, 'acme-api');
    assert.equal(next.version, '0.1.0');
    for (const name of ['bullmq', '@nestjs/bullmq', 'ioredis'])
      assert.equal(next.dependencies[name], undefined);
    assert.ok(next.dependencies['@nestjs/core']);
  });

  it('keeps allowScripts decisions only for installed packages', () => {
    const next = pruneAllowScripts(
      { allowScripts: { argon2: false, prisma: false } },
      { packages: { '': {}, 'node_modules/prisma': {} } },
    );
    assert.deepEqual(next.allowScripts, { prisma: false });
  });

  it('rewrites LICENSE, README and setup blocks', () => {
    assert.equal(
      setCopyright('Copyright (c) 2026 Someone\n', 'Acme $& Partners', 2027),
      'Copyright (c) 2027 Acme $& Partners\n',
    );
    assert.equal(
      setReadmeTitle(
        '# Starter\n\nOld text.\n\n## Next\n',
        'Acme API',
        'New text.',
      ),
      '# Acme API\n\nNew text.\n\n## Next\n',
    );
    assert.equal(
      removeSetupBlocks('a\n<!-- @setup:start -->\nb\n<!-- @setup:end -->\nc'),
      'a\nc',
    );
  });

  it('derives profiles and migration names', () => {
    assert.equal(
      deriveProfile(manifest, Object.keys(manifest.modules)),
      'full',
    );
    assert.equal(deriveProfile(manifest, []), 'minimal');
    assert.equal(deriveProfile(manifest, ['users']), 'custom');
    assert.equal(
      baselineMigrationName(new Date('2026-12-11T09:30:05Z')),
      '20261211093005_init',
    );
  });
});

describe('module selections', () => {
  it('accepts selections that keep every dependency', () => {
    for (const kept of [
      [],
      ['users'],
      ['users', 'auth', 'rbac'],
      ['redis', 'queue'],
      ['telemetry'],
      Object.keys(manifest.modules),
    ]) {
      assert.deepEqual(
        moduleSelectionProblems(manifest, kept),
        [],
        kept.join(),
      );
    }
  });

  it('rejects missing dependencies, unknown and repeated names with a way out', () => {
    assert.deepEqual(moduleSelectionProblems(manifest, ['auth']), [
      'Module "auth" requires "users": keep "users" too, or remove "auth"',
    ]);
    assert.deepEqual(moduleSelectionProblems(manifest, ['users', 'rbac']), [
      'Module "rbac" requires "auth": keep "auth" too, or remove "rbac"',
    ]);
    assert.deepEqual(moduleSelectionProblems(manifest, ['queue']), [
      'Module "queue" requires "redis": keep "redis" too, or remove "queue"',
    ]);
    assert.deepEqual(moduleSelectionProblems(manifest, ['redis', 'cache']), [
      `Unknown module "cache" (modules: ${Object.keys(manifest.modules).join(', ')})`,
    ]);
    assert.deepEqual(moduleSelectionProblems(manifest, ['users', 'users']), [
      'Module "users" is listed twice',
    ]);
  });

  it('enumerates exactly the selections that satisfy dependsOn', () => {
    const selections = validModuleSelections(manifest);
    const names = Object.keys(manifest.modules);
    // users → auth → rbac is a chain (4 choices), redis → queue another (3), telemetry is free (2).
    assert.equal(selections.length, 4 * 3 * 2);
    assert.equal(new Set(selections.map((kept) => kept.join())).size, 24);
    for (const kept of selections) {
      assert.deepEqual(moduleSelectionProblems(manifest, kept), []);
      assert.deepEqual(
        kept,
        names.filter((name) => kept.includes(name)),
      );
    }
    assert.deepEqual(selections[0], []);
    assert.deepEqual(selections.at(-1), names);
  });
});

describe('profiles and the feature picker', () => {
  it('names the recommended profile and keeps full and minimal as before', () => {
    const recommended = profileModules(manifest, 'recommended');
    assert.deepEqual(recommended, ['users', 'auth', 'rbac', 'telemetry']);
    assert.deepEqual(moduleSelectionProblems(manifest, recommended), []);
    assert.equal(deriveProfile(manifest, recommended), 'recommended');
    assert.equal(
      deriveProfile(manifest, Object.keys(manifest.modules)),
      'full',
    );
    assert.equal(deriveProfile(manifest, []), 'minimal');
    assert.equal(deriveProfile(manifest, ['users', 'auth']), 'custom');
    for (const module of Object.values(manifest.modules)) {
      assert.equal(typeof module.title, 'string');
      assert.equal(typeof module.recommended, 'boolean');
    }
  });

  it('selects what a module needs and deselects what needs it', () => {
    assert.deepEqual(toggleModule(manifest, [], 'rbac', true), [
      'users',
      'auth',
      'rbac',
    ]);
    assert.deepEqual(
      toggleModule(
        manifest,
        ['users', 'auth', 'rbac', 'telemetry'],
        'users',
        false,
      ),
      ['telemetry'],
    );
    assert.deepEqual(
      toggleModule(manifest, ['redis', 'queue'], 'queue', false),
      ['redis'],
    );
    for (const kept of validModuleSelections(manifest)) {
      for (const name of Object.keys(manifest.modules)) {
        const next = toggleModule(manifest, kept, name, !kept.includes(name));
        assert.deepEqual(
          moduleSelectionProblems(manifest, next),
          [],
          `${kept} ${name}`,
        );
      }
    }
  });

  it('lists the commands from a fresh project to a running API', () => {
    const steps = nextSteps(['users', 'redis'], {
      created: true,
      apiPort: 4000,
      notes: [],
    });
    assert.match(steps, /Created \.env with generated local secrets/);
    assert.match(steps, /nvm use/);
    assert.doesNotMatch(steps, /demo-admin/);
    assert.match(
      nextSteps(['users', 'auth', 'rbac'], { created: true, notes: [] }),
      /node scripts\/demo-admin\.mjs/,
    );
    assert.match(steps, /Docker.*PostgreSQL and Redis/);
    assert.match(steps, /npm run dev .*127\.0\.0\.1:4000\/docs/);
    assert.doesNotMatch(
      steps,
      /docker compose up|npm run db:migrate|sessions|reports/,
    );
    assert.match(
      nextSteps(['users', 'auth', 'queue'], {
        created: true,
        notes: [],
        apiPort: 4001,
      }),
      /4001[\s\S]*sessions[\s\S]*note-reports/,
    );
    assert.match(
      nextSteps([], { created: false, notes: [] }),
      /run "npm run setup"/,
    );
  });
});

describe('starter.modules.json', () => {
  const env = readFileSync('.env.example', 'utf8');

  it('declares paths, packages, environment variables and dependencies that exist', () => {
    for (const [name, module] of Object.entries(manifest.modules)) {
      for (const file of module.paths.filter(
        (entry) => !entry.startsWith('docs/'),
      )) {
        assert.ok(existsSync(file), `${name}: ${file} is missing`);
      }
      for (const dependency of module.packages) {
        assert.ok(
          pkg.dependencies[dependency] ?? pkg.devDependencies[dependency],
          `${name}: ${dependency}`,
        );
      }
      for (const variable of module.env)
        assert.ok(
          env.includes(variable),
          `${name}: ${variable} not in .env.example`,
        );
      for (const required of module.dependsOn)
        assert.ok(manifest.modules[required], `${name}: ${required}`);
    }
  });

  it('gives every directory under src/modules and src/integrations an owner, except notes', () => {
    const owned = new Set(
      Object.values(manifest.modules).flatMap((module) => module.paths),
    );
    for (const area of ['src/modules', 'src/integrations']) {
      for (const dir of readdirSync(area)) {
        if (dir === 'notes') continue;
        assert.ok(owned.has(`${area}/${dir}`), `${area}/${dir} has no owner`);
      }
    }
  });

  it('lists every file that names the starter package in packageNameFiles', () => {
    // Provenance lines ("Based on Tamson Starter Kits' nestjs-starter") keep the starter's name.
    const provenance = new Set(['AGENTS.md', 'docs/architecture.md']);
    const handled = new Set([
      ...manifest.identity.packageNameFiles,
      ...manifest.setupOnly.paths,
      ...(manifest.templateOnly ?? []),
      'package.json',
      'package-lock.json',
    ]);
    const skipped = /^(node_modules|dist|coverage|src\/generated|\.git)(\/|$)/;
    // Local .env files hold secrets and are never read.
    const isLocalEnv = (file) =>
      path.basename(file).startsWith('.env') &&
      path.basename(file) !== '.env.example';
    const missing = readdirSync('.', { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        path.relative('.', path.join(entry.parentPath, entry.name)),
      )
      .filter(
        (file) =>
          !skipped.test(file) &&
          !isLocalEnv(file) &&
          !handled.has(file) &&
          !provenance.has(file) &&
          readFileSync(file, 'utf8').includes(manifest.identity.packageName),
      );
    assert.deepEqual(missing, []);
  });

  it('tags only self-contained lines; multi-line statements use :start/:end blocks', () => {
    const skipped = /^(node_modules|dist|coverage|src\/generated)(\/|$)/;
    const files = readdirSync('.', { recursive: true })
      .map(String)
      .filter(
        (file) => !skipped.test(file) && /\.(ts|mjs|js|ya?ml)$/.test(file),
      );
    const offenders = [];
    for (const file of files) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          if (!/@module [a-z]+(\s|$)/.test(line) || /:(start|end)\b/.test(line))
            return;
          const code = line.replace(/\s*(\/\/|#).*$/, '').trim();
          if (/^[\]})]/.test(code) || /[[{(]$/.test(code))
            offenders.push(`${file}:${index + 1}`);
        });
    }
    assert.deepEqual(offenders, []);
  });
});

describe('findResidue', () => {
  it('reports leftovers of removed modules, tags, packages and the starter identity', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'residue-'));
    try {
      mkdirSync(path.join(root, 'src'));
      writeFileSync(
        path.join(root, 'src/app.ts'),
        "import { QueueModule } from './q.js';\n// @module redis\n",
      );
      writeFileSync(
        path.join(root, 'README.md'),
        '# Tamson NestJS Starter API\n',
      );
      writeFileSync(
        path.join(root, 'src/notes.ts'),
        '/** Lines tagged `@module` are removed by init. */\n',
      );
      writeFileSync(
        path.join(root, 'package-lock.json'),
        JSON.stringify({
          packages: { '': { dependencies: { bullmq: '^6' } } },
        }),
      );
      writeFileSync(
        path.join(root, 'openapi.json'),
        JSON.stringify({
          paths: { '/v1/note-reports': { post: { tags: ['queue'] } } },
        }),
      );
      const findings = findResidue(root, {
        manifest,
        removed: ['queue'],
        inputs: { displayName: 'Acme API', databaseName: 'nestjs_starter' },
      });
      assert.deepEqual(findings.sort(), [
        'README.md: "Tamson NestJS Starter API" (starter identity)',
        'openapi.json: "note-reports" (removed module queue)',
        'openapi.json: tag "queue" of removed module queue',
        'package-lock.json: "bullmq" is still a direct dependency',
        'src/app.ts: "QueueModule" (removed module queue)',
        'src/app.ts: leftover @module marker',
        'src/notes.ts: leftover @module marker',
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('pruneRenovateRules', () => {
  const renovate = JSON.parse(readFileSync('renovate.json', 'utf8'));
  const all = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  const packagesOf = (names) =>
    names.flatMap((name) => manifest.modules[name].packages);
  const groups = (config) => config.packageRules.map((rule) => rule.groupName);

  it('drops groups whose packages all belong to removed modules', () => {
    const pruned = pruneRenovateRules(
      renovate,
      packagesOf(Object.keys(manifest.modules)),
      all,
    );
    assert.ok(groups(renovate).includes('OpenTelemetry'));
    assert.ok(!groups(pruned).includes('OpenTelemetry'));
    const json = JSON.stringify(pruned);
    assert.ok(!json.includes('@opentelemetry'));
    assert.ok(!json.includes('import-in-the-middle'));
  });

  it('keeps patterns that still match kept packages', () => {
    const pruned = pruneRenovateRules(
      renovate,
      packagesOf(Object.keys(manifest.modules)),
      all,
    );
    for (const group of ['NestJS', 'Prisma', 'Vitest', 'SWC'])
      assert.ok(groups(pruned).includes(group), group);
    assert.deepEqual(pruneRenovateRules(renovate, [], all), renovate);
  });
});

describe('verifyStagedIdentity', () => {
  it('accepts a problem type base URL that Prettier wrapped', () => {
    const project = mkdtempSync(path.join(tmpdir(), 'identity-'));
    try {
      const inputs = {
        packageName: 'acme-inventory',
        displayName: 'Acme Inventory API',
        databaseName: 'acme_inventory',
        problemTypeBaseUrl: 'https://errors.acme.example/problems',
      };
      writeFileSync(
        path.join(project, 'package.json'),
        JSON.stringify({ name: inputs.packageName }),
      );
      writeFileSync(
        path.join(project, 'openapi.json'),
        JSON.stringify({ info: { title: inputs.displayName } }),
      );
      writeFileSync(
        path.join(project, 'compose.yaml'),
        `name: acme-inventory\nPOSTGRES_DB: \${POSTGRES_DB:-acme_inventory}\n`,
      );
      const identityFile = path.join(project, manifest.identity.file);
      mkdirSync(path.dirname(identityFile), { recursive: true });
      writeFileSync(
        identityFile,
        "export const PROBLEM_TYPE_BASE_URL: string | undefined =\n  'https://errors.acme.example/problems';\n",
      );
      assert.deepEqual(verifyStagedIdentity(project, inputs, manifest), []);
      writeFileSync(
        identityFile,
        'export const PROBLEM_TYPE_BASE_URL: string | undefined = undefined;\n',
      );
      assert.equal(verifyStagedIdentity(project, inputs, manifest).length, 1);
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
});

describe('workspace safety before apply', () => {
  it('preserves edits and rejects a different clean HEAD', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'tamson-init-safety-'));
    const git = (...args) =>
      execFileSync('git', args, {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    const commit = (message) =>
      git(
        '-c',
        'user.name=Init Test',
        '-c',
        'user.email=init@example.invalid',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '-qm',
        message,
      );
    const file = path.join(root, 'example.txt');
    try {
      git('init', '-q');
      writeFileSync(file, 'original');
      git('add', 'example.txt');
      commit('initial');
      const head = verifyWorkspaceSafety(root);
      assert.equal(verifyWorkspaceSafety(root, head), head);

      writeFileSync(file, 'intervening edit');
      assert.throws(
        () => verifyWorkspaceSafety(root, head),
        /working tree must be clean/,
      );
      assert.equal(readFileSync(file, 'utf8'), 'intervening edit');

      git('add', 'example.txt');
      commit('do not replace');
      assert.throws(() => verifyWorkspaceSafety(root, head), /HEAD changed/);
      assert.equal(readFileSync(file, 'utf8'), 'intervening edit');

      writeFileSync(path.join(root, 'fresh.txt'), 'untracked');
      assert.throws(
        () => verifyWorkspaceSafety(root, git('rev-parse', 'HEAD').trim()),
        /fresh.txt/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('module public APIs after removal', () => {
  // Found by create-tamson-app: keeping users and auth without rbac failed Knip in staging,
  // because users/index.ts still exported a DTO that only rbac imports.
  it('drops the users exports that only rbac imports when rbac is removed', () => {
    const root = path.resolve(import.meta.dirname, '..');
    const file = path.join(root, 'src/modules/users/index.ts');
    // These tests also run in the initializer's staging copy, where users may be removed.
    if (!existsSync(file)) return;
    const index = readFileSync(file, 'utf8');
    const kept = ['users', 'auth', 'redis', 'queue', 'telemetry'];
    const after = applyMarkers(index, { removed: ['rbac'], kept });
    assert.doesNotMatch(after, /UserSummaryDto/);
    assert.match(after, /normalizeEmail/);
    assert.match(after, /UsersService/);
  });
});
