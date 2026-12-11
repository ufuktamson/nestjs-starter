#!/usr/bin/env node
// Checks every valid selection of optional modules without installing anything: each selection
// is staged exactly as `npm run init` stages it (stageProject), linked to this checkout's
// node_modules, and run through the gates that module removal can break: Prisma client
// generation, formatting as init does, lint, typecheck, Knip, Prisma schema validation, the unit
// and script tests and the residue check. npm install, the baseline migration, openapi.json and the build
// stay with the real initializer, which CI runs for the full and minimal profiles; integration
// and end-to-end tests need PostgreSQL and run there too.
//
//   npm run check:modules                        every valid selection
//   npm run check:modules -- --only users,auth   one selection ("" for none)
//   npm run check:modules -- --jobs 2            parallel selections (default 3)
//
// Uncommitted changes to tracked files are included (git stash create); nothing is written to
// the working tree. Setup-only: removed by initialization.
import { readFileSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  findResidue,
  moduleSelectionProblems,
  stageProject,
  validModuleSelections,
} from './init-project.mjs';
import { npmCommand, npxCommand, run, runStreaming } from './lib/process.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(
  readFileSync(path.join(root, 'starter.modules.json'), 'utf8'),
);
const identity = JSON.parse(
  readFileSync(path.join(root, '.github/ci/init-minimal.json'), 'utf8'),
);

// Rewritten by steps 4 (npm install) and 5 (baseline migration, openapi.json) of the real
// initializer, which this check does not run.
const REGENERATED = [
  'openapi.json:',
  'package-lock.json:',
  'prisma/migrations/',
];

/** Step 4 drops allowScripts entries for packages the lockfile no longer installs. */
function prunedByInstall(finding, pkg) {
  const match = /^package\.json: "([^"]+)"/.exec(finding);
  if (!match) return false;
  const name = match[1];
  return (
    name in (pkg.allowScripts ?? {}) &&
    !(name in (pkg.dependencies ?? {})) &&
    !(name in (pkg.devDependencies ?? {}))
  );
}

const CHECKS = [
  // [name, command, args, prerequisite: later checks are meaningless if it fails]
  ['prisma generate', npxCommand, ['prisma', 'generate'], true],
  [
    'format',
    npxCommand,
    ['prettier', '--write', '--log-level', 'warn', '.'],
    true,
  ],
  ['lint', npmCommand, ['run', 'lint']],
  ['typecheck', npmCommand, ['run', 'typecheck']],
  ['knip', npmCommand, ['run', 'knip']],
  ['prisma validate', npxCommand, ['prisma', 'validate']],
  ['unit tests', npmCommand, ['test']],
  ['script tests', npmCommand, ['run', 'test:scripts']],
];

function parseArgs(argv) {
  const args = { only: undefined, jobs: 3 };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--only') {
      args.only = argv[++index]
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean);
    } else if (argv[index] === '--jobs')
      args.jobs = Math.max(1, Number(argv[++index]) || 1);
    else throw new Error(`Unknown argument: ${argv[index]}`);
  }
  return args;
}

async function checkSelection(head, kept) {
  const removed = Object.keys(manifest.modules).filter(
    (name) => !kept.includes(name),
  );
  const inputs = { ...identity, modules: kept };
  const plan = { kept, removed };
  const { staging, project } = stageProject(
    root,
    head,
    inputs,
    plan,
    manifest,
    {
      quiet: true,
    },
  );
  const failures = [];
  try {
    symlinkSync(
      path.join(root, 'node_modules'),
      path.join(project, 'node_modules'),
      'dir',
    );
    for (const [name, command, args, prerequisite] of CHECKS) {
      try {
        await runStreaming(command, args, { cwd: project });
      } catch (error) {
        failures.push({ name, output: error.output ?? error.message });
        if (prerequisite) return failures;
      }
    }
    const pkg = JSON.parse(
      readFileSync(path.join(project, 'package.json'), 'utf8'),
    );
    const residue = findResidue(project, { manifest, removed, inputs }).filter(
      (finding) =>
        !REGENERATED.some((prefix) => finding.startsWith(prefix)) &&
        !prunedByInstall(finding, pkg),
    );
    if (residue.length > 0)
      failures.push({ name: 'residue', output: residue.join('\n') });
    return failures;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.only) {
    const problems = moduleSelectionProblems(manifest, args.only);
    if (problems.length > 0) {
      console.error(`Invalid selection:\n  - ${problems.join('\n  - ')}`);
      return 2;
    }
  }
  const selections = args.only ? [args.only] : validModuleSelections(manifest);
  const head =
    run('git', ['stash', 'create'], { cwd: root }) ||
    run('git', ['rev-parse', 'HEAD'], { cwd: root });
  console.log(
    `Checking ${selections.length} module selection(s) of ${head.slice(0, 12)}, ${args.jobs} at a time`,
  );
  const failures = [];
  let next = 0;
  const worker = async () => {
    while (next < selections.length) {
      const kept = selections[next++];
      const label = kept.length > 0 ? kept.join(',') : '(none)';
      const started = Date.now();
      const result = await checkSelection(head, kept);
      const seconds = Math.round((Date.now() - started) / 1000);
      if (result.length > 0) {
        failures.push(...result.map((failure) => ({ label, ...failure })));
        const names = result.map((failure) => failure.name).join(', ');
        console.log(`FAIL ${label} (${names}; ${seconds}s)`);
      } else console.log(`PASS ${label} (${seconds}s)`);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(args.jobs, selections.length) }, worker),
  );
  for (const failure of failures) {
    console.log(
      `\n--- ${failure.label}: ${failure.name}\n${failure.output.trim().split('\n').slice(-30).join('\n')}`,
    );
  }
  const failed = new Set(failures.map((failure) => failure.label)).size;
  console.log(
    `\n${selections.length - failed} of ${selections.length} selections passed`,
  );
  return failures.length === 0 ? 0 : 1;
}

process.exitCode = await main();
