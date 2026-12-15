#!/usr/bin/env node
// Initializes a project from this starter: API identity, database name, optional modules.
// Stage, verify, apply (engineering-standards ADR-0011). Node.js built-ins only.
//
//   npm run init                                   interactive
//   npm run init -- --config init.json [--yes]    non-interactive (CI, create-tamson-app)
//   npm run init -- --config init.json --dry-run  steps 1-2 and the plan; nothing is written
//
// The script never commits, pushes, contacts hosted services, writes credentials, touches a
// database, or runs git reset, git clean or git checkout. Setup-only: it removes itself at the end.
import {
  featureChoices,
  finishSetup,
  nested,
  progress,
  projectSummary,
  verbose,
  welcome,
} from './lib/onboarding.mjs';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  deriveInputs,
  toDatabaseName,
  toPackageName,
  validateDatabaseName,
  validateDisplayName,
  validateInputs,
  validatePackageName,
  validateProblemTypeBaseUrl,
} from './lib/inputs.mjs';
import { createPrompter, PromptCancelled } from './lib/prompt.mjs';
import { createEnv, LOCAL_API_PORT } from './setup-env.mjs';
import {
  npmCommand,
  npxCommand,
  run,
  runRaw,
  runStreaming,
} from './lib/process.mjs';

const MANIFEST = 'starter.modules.json';
const MARKER_FILE = '.starter-kit.json';
const MIGRATIONS = 'prisma/migrations';
const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.mts',
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.md',
  '.yml',
  '.yaml',
  '.prisma',
  '.sql',
  '.toml',
  '.txt',
  '.example',
  '',
]);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage']);

// --- Pure text transformations (unit tested) -------------------------------------------------

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Applies `@module <name>` markers. Removed modules lose their tagged lines and `:start`/`:end`
 * blocks; kept modules keep their code and lose only the marker comments.
 */
export function applyMarkers(text, { removed = [], kept = [] }) {
  if (!text.includes('@module ')) return text;
  const blockPattern = /@module ([\w-]+):(start|end)\b/;
  const linePattern = /@module ([\w-]+)(?![\w:-])/;
  const output = [];
  let skipping = null;
  for (const line of text.split('\n')) {
    const block = line.match(blockPattern);
    if (block) {
      const [, name, edge] = block;
      if (removed.includes(name)) {
        if (edge === 'start') skipping = name;
        else if (skipping === name) skipping = null;
        continue;
      }
      if (kept.includes(name)) continue; // drop the marker line itself
    }
    if (skipping) continue;
    const tag = line.match(linePattern);
    if (tag && removed.includes(tag[1])) continue;
    if (tag && kept.includes(tag[1])) {
      output.push(stripMarkerComment(line, `@module ${tag[1]}`));
      continue;
    }
    output.push(line);
  }
  if (skipping) throw new Error(`Unterminated @module ${skipping}:start block`);
  return output.join('\n');
}

function stripMarkerComment(line, markerText) {
  const marker = escapeRegExp(markerText);
  return line
    .replace(new RegExp(`\\s*\\/\\/\\s*${marker}\\s*$`), '')
    .replace(new RegExp(`\\s*#\\s*${marker}\\s*$`), '')
    .replace(new RegExp(`\\s*<!--\\s*${marker}\\s*-->`, 'g'), '');
}

/** Removes `@setup:start` ... `@setup:end` blocks (template-only content). */
export function removeSetupBlocks(text) {
  if (!text.includes('@setup:')) return text;
  const output = [];
  let skipping = false;
  for (const line of text.split('\n')) {
    if (/@setup:start\b/.test(line)) {
      skipping = true;
      continue;
    }
    if (/@setup:end\b/.test(line)) {
      skipping = false;
      continue;
    }
    if (!skipping) output.push(line);
  }
  if (skipping) throw new Error('Unterminated @setup:start block');
  return output.join('\n');
}

export function setPackageMetadata(pkg, inputs, removedModules, manifest) {
  const next = JSON.parse(JSON.stringify(pkg));
  next.name = inputs.packageName;
  next.version = '0.1.0';
  next.description = inputs.description;
  next.author = inputs.copyrightHolder;
  for (const name of removedModules) {
    for (const dependency of manifest.modules[name].packages ?? []) {
      delete next.dependencies?.[dependency];
      delete next.devDependencies?.[dependency];
    }
  }
  return next;
}

/**
 * Drops Renovate package patterns (exact names or `scope/*` globs) that match only removed
 * packages, then rules left without patterns. Patterns that also match kept packages stay.
 */
export function pruneRenovateRules(config, removedPackages, allPackages) {
  const removed = new Set(removedPackages);
  const matches = (pattern, name) =>
    pattern.endsWith('*')
      ? name.startsWith(pattern.slice(0, -1))
      : pattern === name;
  const obsolete = (pattern) => {
    if (!/^[@\w][\w./@-]*\*?$/.test(pattern)) return false; // regex or negation: keep
    const matched = allPackages.filter((name) => matches(pattern, name));
    return matched.length > 0 && matched.every((name) => removed.has(name));
  };
  const next = JSON.parse(JSON.stringify(config));
  next.packageRules = (next.packageRules ?? []).flatMap((rule) => {
    if (!Array.isArray(rule.matchPackageNames)) return [rule];
    const kept = rule.matchPackageNames.filter((pattern) => !obsolete(pattern));
    if (kept.length === 0) return [];
    return [{ ...rule, matchPackageNames: kept }];
  });
  return next;
}

/** Keeps `allowScripts` decisions only for packages that are still installed. */
export function pruneAllowScripts(pkg, lock) {
  if (!pkg.allowScripts) return pkg;
  const installed = new Set(
    Object.keys(lock.packages ?? {}).map((key) =>
      key.replace(/^.*node_modules\//, ''),
    ),
  );
  const next = JSON.parse(JSON.stringify(pkg));
  for (const name of Object.keys(next.allowScripts)) {
    if (!installed.has(name)) delete next.allowScripts[name];
  }
  return next;
}

/** Writes the API title and Problem Details base URL into the identity file. */
export function setApiIdentity(source, { displayName, problemTypeBaseUrl }) {
  const title = /(title: )'[^'\n]*'/;
  const base =
    /(export const PROBLEM_TYPE_BASE_URL: string \| undefined =)[^;]*;/;
  if (!title.test(source) || !base.test(source)) {
    throw new Error(
      'api-info.ts no longer has the expected title and PROBLEM_TYPE_BASE_URL',
    );
  }
  return source
    .replace(title, `$1'${displayName}'`)
    .replace(
      base,
      `$1 ${problemTypeBaseUrl === null ? 'undefined' : `'${problemTypeBaseUrl}'`};`,
    );
}

export function setCopyright(license, holder, year) {
  return license.replace(
    /^Copyright \(c\) .*$/m,
    () => `Copyright (c) ${year} ${holder}`,
  );
}

/** Replaces the first level-one heading and the paragraph after it. */
export function setReadmeTitle(readme, title, description) {
  return readme.replace(
    /^# .*\n(?:\n(?!#)[^\n]+(?:\n[^\n#][^\n]*)*)?/m,
    `# ${title}\n\n${description}`,
  );
}

/**
 * Problems with a selection of optional modules to keep: unknown or repeated names, and kept
 * modules whose dependencies are not kept (`dependsOn` in starter.modules.json).
 */
export function moduleSelectionProblems(manifest, kept) {
  const known = Object.keys(manifest.modules);
  const problems = [];
  for (const [index, name] of kept.entries()) {
    if (kept.indexOf(name) !== index)
      problems.push(`Module "${name}" is listed twice`);
    else if (!manifest.modules[name]) {
      problems.push(`Unknown module "${name}" (modules: ${known.join(', ')})`);
    }
    for (const dependency of manifest.modules[name]?.dependsOn ?? []) {
      if (!kept.includes(dependency) && kept.indexOf(name) === index) {
        problems.push(
          `Module "${name}" requires "${dependency}": keep "${dependency}" too, or remove "${name}"`,
        );
      }
    }
  }
  return problems;
}

/** Every valid selection of optional modules, in manifest order (used by the module matrix). */
export function validModuleSelections(manifest) {
  const names = Object.keys(manifest.modules);
  const selections = [];
  for (let mask = 0; mask < 2 ** names.length; mask += 1) {
    const kept = names.filter((_, bit) => mask & (2 ** bit));
    if (moduleSelectionProblems(manifest, kept).length === 0)
      selections.push(kept);
  }
  return selections;
}

/** Modules each profile keeps; "custom" is any other selection. */
export function profileModules(manifest, profile) {
  const all = Object.keys(manifest.modules);
  if (profile === 'full') return all;
  if (profile === 'minimal') return [];
  if (profile === 'recommended')
    return all.filter((name) => manifest.modules[name].recommended);
  throw new Error(`Unknown profile "${profile}"`);
}

export function deriveProfile(manifest, keptModules) {
  const same = (profile) =>
    profileModules(manifest, profile).join() === keptModules.join();
  // Full first: when every module is recommended, the full profile keeps its name.
  return ['full', 'minimal', 'recommended'].find(same) ?? 'custom';
}

/**
 * Selecting a module also selects what it needs; deselecting one also deselects what needs it.
 * Returns the selection in manifest order.
 */
export function toggleModule(manifest, kept, name, on) {
  const next = new Set(kept);
  const visit = (current) => {
    if (on ? next.has(current) : !next.has(current)) return;
    if (on) next.add(current);
    else next.delete(current);
    const related = on
      ? (manifest.modules[current].dependsOn ?? [])
      : Object.keys(manifest.modules).filter((other) =>
          (manifest.modules[other].dependsOn ?? []).includes(current),
        );
    for (const other of related) visit(other);
  };
  visit(name);
  return Object.keys(manifest.modules).filter((module) => next.has(module));
}

/** `20261211093000_init`: Prisma's migration directory format, in UTC. */
export function baselineMigrationName(date) {
  const stamp = date.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  return `${stamp}_init`;
}

// --- File helpers ----------------------------------------------------------------------------

function isTextFile(file) {
  const base = path.basename(file);
  if (base.startsWith('.') && !base.includes('.', 1)) return true; // .gitignore, .npmrc
  if (base === 'Dockerfile') return true;
  return TEXT_EXTENSIONS.has(path.extname(file));
}

function walk(dir, base = dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name))
        files.push(...walk(path.join(dir, entry.name), base));
    } else if (entry.isFile()) {
      files.push(path.relative(base, path.join(dir, entry.name)));
    }
  }
  return files;
}

function transformTextFiles(root, transform, { exclude = () => false } = {}) {
  for (const file of walk(root)) {
    if (exclude(file) || !isTextFile(file)) continue;
    const full = path.join(root, file);
    const before = readFileSync(full, 'utf8');
    const after = transform(before, file);
    if (after !== before) writeFileSync(full, after);
  }
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const writeJson = (file, value) =>
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

function removeEmptyParents(root, file) {
  let dir = path.dirname(path.join(root, file));
  while (dir.startsWith(root) && dir !== root) {
    try {
      if (readdirSync(dir).length > 0) return;
      rmdirSync(dir);
    } catch {
      return;
    }
    dir = path.dirname(dir);
  }
}

/** Files of the staged project that git would track: honors .gitignore, skips node_modules. */
function listProjectFiles(project) {
  run('git', ['init', '--quiet'], { cwd: project });
  const files = run(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    {
      cwd: project,
    },
  );
  rmSync(path.join(project, '.git'), { recursive: true, force: true });
  return files.split('\0').filter(Boolean);
}

const isUnder = (entries) => (file) =>
  entries.some((entry) => file === entry || file.startsWith(`${entry}/`));

// --- Inputs ----------------------------------------------------------------------------------

function parseArgs(argv) {
  const args = { config: null, dryRun: false, yes: false, keepStaging: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--config') args.config = argv[++index];
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--yes') args.yes = true;
    else if (arg === '--keep-staging') args.keepStaging = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

const firstProblem = (problems) => problems[0];

/** Asks for the profile, then (for Custom) each optional module. */
async function promptModules(prompter, manifest) {
  const recommended = profileModules(manifest, 'recommended');
  const profile = await prompter.select('Which features do you want?', [
    {
      value: 'recommended',
      label: 'Recommended',
      description:
        'Start with a practical set of features for most projects. Review your choices before creating it.',
    },
    {
      value: 'full',
      label: 'Full',
      description:
        'Try every optional feature, including the ones you can leave out of a smaller project.',
    },
    {
      value: 'minimal',
      label: 'Minimal',
      description:
        'No optional features: health checks, errors, logs and OpenAPI only.',
    },
    {
      value: 'custom',
      label: 'Custom',
      description: 'Read what each feature does and pick only what you need.',
    },
  ]);
  if (profile !== 'custom') return profileModules(manifest, profile);
  return prompter.multiSelect(
    'Choose the features to keep',
    featureChoices(manifest),
    {
      initial: recommended,
      toggle: (kept, name, on) => toggleModule(manifest, kept, name, on),
      validate: (kept) => moduleSelectionProblems(manifest, kept)[0],
    },
  );
}

async function promptInputs(manifest, prompter) {
  prompter.heading('Set up your NestJS API');
  prompter.note(
    'A few questions; press Enter to accept a suggestion. Everything can be changed later.',
  );
  const displayName = await prompter.text('Project name', {
    hint: 'Shown as the API title in the API docs (Swagger), e.g. "Acme Inventory API".',
    validate: (value) => firstProblem(validateDisplayName(value)),
  });
  const description = await prompter.text('One-sentence description', {
    initial: `${displayName}, a REST API built with NestJS.`,
    hint: 'Used in README.md and package.json.',
    validate: (value) => (value ? undefined : 'A description is required'),
  });
  const copyrightHolder = await prompter.text('Who owns this code?', {
    hint:
      'Enter the person or company that owns the code, for example Maya Chen or Acme Ltd. ' +
      'The name you enter appears in the MIT license. Check with your employer or client if you are unsure.',
    validate: (value) =>
      value ? undefined : 'Enter the owner as it should appear in LICENSE',
  });
  const modules = await promptModules(prompter, manifest);

  let { packageName, databaseName, problemTypeBaseUrl } = deriveInputs({
    displayName,
  });
  packageName ??= '';
  databaseName ??= '';
  const ready =
    packageName !== '' && validatePackageName(packageName).length === 0;
  const review = !ready
    ? true
    : await prompter.select('Advanced settings', [
        {
          value: false,
          label: 'Use development defaults',
          description: 'Recommended.',
        },
        { value: true, label: 'Edit advanced settings' },
      ]);
  if (review) {
    packageName = await prompter.text('npm package name', {
      initial: packageName,
      hint: 'Lowercase words joined by hyphens; also names the Docker Compose project.',
      validate: (value) => firstProblem(validatePackageName(value)),
    });
    databaseName = await prompter.text('PostgreSQL database name', {
      initial: toDatabaseName(packageName),
      hint: 'Lowercase letters, digits and underscores; used by Docker Compose and .env.',
      validate: (value) => firstProblem(validateDatabaseName(value)),
    });
    const base = await prompter.text(
      'Problem Details type base URL (optional)',
      {
        hint:
          'Error responses carry a "type" link that identifies the error. Leave this empty to use ' +
          '"about:blank", which is right for most projects. Set a URL such as ' +
          'https://docs.acme.com/errors only if you will publish a page per error code there.',
        validate: (value) =>
          value === ''
            ? undefined
            : firstProblem(validateProblemTypeBaseUrl(value)),
      },
    );
    problemTypeBaseUrl = base === '' ? null : base;
  } else {
    packageName ||= toPackageName(displayName);
  }
  return {
    displayName,
    packageName,
    description,
    copyrightHolder,
    databaseName,
    problemTypeBaseUrl,
    modules,
  };
}

// --- Lifecycle -------------------------------------------------------------------------------

class StepError extends Error {
  constructor(step, message, output) {
    super(message);
    this.step = step;
    this.output = output;
  }
}

const log = (message) => {
  if (
    verbose() ||
    /^(Warning|Cancelled|Dry run|Delete|Staging kept)/.test(message)
  ) {
    console.log('[init] ' + message);
  }
};
const step = (number, title) => {
  if (verbose()) console.log('[init] Step ' + number + '/8: ' + title);
  else if (number === 3) progress(1, 3, 'Prepare project files');
  else if (number === 4)
    progress(2, 3, 'Install dependencies and verify the project');
  else if (number === 7) progress(3, 3, 'Save the verified project');
};

function satisfiesEngine(version) {
  const [major, minor] = version.split('.').map(Number);
  return major === 26 && minor >= 15;
}

function stepValidate(inputs, manifest) {
  step(1, 'Validate inputs and prerequisites');
  const problems = [];
  if (!satisfiesEngine(process.versions.node)) {
    problems.push(
      `Node.js >=26.15.0 <27 is required (running ${process.versions.node})`,
    );
  }
  for (const [tool, toolArgs] of [
    ['git', ['--version']],
    [npmCommand, ['--version']],
  ]) {
    try {
      run(tool, toolArgs);
    } catch {
      problems.push(`${tool} is required on PATH`);
    }
  }
  const result = validateInputs(inputs);
  problems.push(...result.problems);
  const kept = Array.isArray(inputs.modules) ? inputs.modules : [];
  problems.push(...moduleSelectionProblems(manifest, kept));
  if (problems.length > 0)
    throw new StepError(1, `Invalid input:\n  - ${problems.join('\n  - ')}`);
  for (const warning of result.warnings) log(`Warning: ${warning}`);
  const removed = Object.keys(manifest.modules).filter(
    (name) => !kept.includes(name),
  );
  return { kept, removed, profile: deriveProfile(manifest, kept) };
}

export function verifyWorkspaceSafety(root, expectedHead) {
  const stepNumber = expectedHead === undefined ? 2 : 7;
  let head;
  try {
    head = run('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root });
  } catch {
    throw new StepError(
      stepNumber,
      'This directory has no commit yet. Commit it once, then run init again:\n' +
        '  git init && git add -A && git commit -m "chore: import starter"',
    );
  }
  if (expectedHead !== undefined && head !== expectedHead)
    throw new StepError(
      stepNumber,
      'HEAD changed during initialization; no staged files were applied.',
    );
  const status = runRaw(
    'git',
    ['status', '--porcelain=v1', '--untracked-files=all'],
    {
      cwd: root,
    },
  );
  if (status.trim() !== '') {
    throw new StepError(
      stepNumber,
      'The working tree must be clean, including untracked files, so that nothing can be lost.\n' +
        `Commit, stash or remove these paths, then run init again:\n${status.trimEnd()}`,
    );
  }
  if (existsSync(path.join(root, MARKER_FILE))) {
    throw new StepError(
      stepNumber,
      `${MARKER_FILE} exists: this project was already initialized.`,
    );
  }
  return head;
}

function stepStage(root, head, inputs, plan, manifest) {
  step(3, 'Stage the verified commit and remove unselected modules');
  return stageProject(root, head, inputs, plan, manifest);
}

/**
 * Step 3 without its heading: a staging copy of `head` with the plan's modules removed and the
 * identity applied. Also used by the module matrix check (scripts/check-module-matrix.mjs).
 */
export function stageProject(
  root,
  head,
  inputs,
  plan,
  manifest,
  { quiet = false } = {},
) {
  const note = quiet ? () => {} : log;
  const staging = mkdtempSync(path.join(tmpdir(), 'tamson-init-'));
  const project = path.join(staging, 'project');
  mkdirSync(project);
  const archive = path.join(staging, 'head.tar');
  run('git', ['archive', '--format=tar', '-o', archive, head], { cwd: root });
  run('tar', ['-xf', archive, '-C', project]);
  rmSync(archive);
  note(`Staging: ${project}`);

  for (const file of manifest.templateOnly ?? [])
    rmSync(path.join(project, file), { recursive: true, force: true });
  for (const name of plan.removed) {
    for (const file of manifest.modules[name].paths) {
      rmSync(path.join(project, file), { recursive: true, force: true });
    }
    note(`Removed module "${name}"`);
  }
  // The staged copy is the final project: setup-only files, scripts and @setup blocks go now, so
  // step 6 validates exactly what step 7 applies.
  for (const file of manifest.setupOnly.paths)
    rmSync(path.join(project, file), { recursive: true, force: true });

  const { identity } = manifest;
  const packageNameFiles = new Set(identity.packageNameFiles);
  const databaseNameFiles = new Set(identity.databaseNameFiles);
  transformTextFiles(
    project,
    (text, file) => {
      let next = removeSetupBlocks(applyMarkers(text, plan));
      next = next.split(identity.displayName).join(inputs.displayName);
      if (packageNameFiles.has(file))
        next = next.split(identity.packageName).join(inputs.packageName);
      if (databaseNameFiles.has(file))
        next = next.split(identity.databaseName).join(inputs.databaseName);
      return next;
    },
    {
      exclude: (file) =>
        file === 'package-lock.json' || file.startsWith(`${MIGRATIONS}/`),
    },
  );

  const identityFile = path.join(project, identity.file);
  writeFileSync(
    identityFile,
    setApiIdentity(readFileSync(identityFile, 'utf8'), inputs),
  );
  const readmeFile = path.join(project, 'README.md');
  if (existsSync(readmeFile)) {
    writeFileSync(
      readmeFile,
      setReadmeTitle(
        readFileSync(readmeFile, 'utf8'),
        inputs.displayName,
        inputs.description,
      ),
    );
  }
  const pkgFile = path.join(project, 'package.json');
  const pkg = setPackageMetadata(
    readJson(pkgFile),
    inputs,
    plan.removed,
    manifest,
  );
  for (const script of manifest.setupOnly.scripts) delete pkg.scripts[script];
  writeJson(pkgFile, pkg);
  const renovateFile = path.join(project, 'renovate.json');
  if (existsSync(renovateFile)) {
    const starterPkg = readJson(path.join(root, 'package.json'));
    writeJson(
      renovateFile,
      pruneRenovateRules(
        readJson(renovateFile),
        plan.removed.flatMap((name) => manifest.modules[name].packages ?? []),
        Object.keys({
          ...starterPkg.dependencies,
          ...starterPkg.devDependencies,
        }),
      ),
    );
  }
  const licenseFile = path.join(project, 'LICENSE');
  writeFileSync(
    licenseFile,
    setCopyright(
      readFileSync(licenseFile, 'utf8'),
      inputs.copyrightHolder,
      new Date().getFullYear(),
    ),
  );
  return { staging, project };
}

async function stepDependencies(project) {
  step(4, 'Reconcile dependencies (npm install, then npm ci)');
  await runStreaming(npmCommand, ['install', '--no-audit', '--no-fund'], {
    operation: 'Resolve dependencies',
    cwd: project,
  });
  const pkgFile = path.join(project, 'package.json');
  const lock = readJson(path.join(project, 'package-lock.json'));
  writeJson(pkgFile, pruneAllowScripts(readJson(pkgFile), lock));
  await runStreaming(npmCommand, ['install', '--no-audit', '--no-fund'], {
    operation: 'Apply dependency script approvals',
    cwd: project,
  });
  await runStreaming(npmCommand, ['ci', '--no-audit', '--no-fund'], {
    operation: 'Install locked dependencies',
    cwd: project,
  });
}

/**
 * Removing a module removes its Prisma models, so the committed history no longer matches the
 * schema: it is replaced by one baseline migration generated from the remaining schema. The full
 * profile keeps the committed history.
 */
async function stepRegenerate(project, plan, manifest) {
  step(5, 'Regenerate the baseline migration and openapi.json, then format');
  const schemaRemoved = plan.removed.some((name) =>
    manifest.modules[name].paths.some((file) =>
      file.startsWith('prisma/schema/'),
    ),
  );
  if (schemaRemoved) {
    const migrations = path.join(project, MIGRATIONS);
    for (const entry of readdirSync(migrations, { withFileTypes: true })) {
      if (entry.isDirectory())
        rmSync(path.join(migrations, entry.name), { recursive: true });
    }
    const name = baselineMigrationName(new Date());
    mkdirSync(path.join(migrations, name));
    await runStreaming(
      npxCommand,
      [
        'prisma',
        'migrate',
        'diff',
        '--from-empty',
        '--to-schema',
        'prisma/schema',
        '--script',
        '--output',
        `${MIGRATIONS}/${name}/migration.sql`,
      ],
      { cwd: project },
    );
    log(`Baseline migration ${name} generated from the remaining schema`);
  }
  // Removing tagged lines can leave formatting that Prettier would change, so format first.
  await runStreaming(
    npxCommand,
    ['prettier', '--write', '--log-level', 'warn', '.'],
    {
      cwd: project,
    },
  );
  await runStreaming(npmCommand, ['run', 'openapi:generate'], { cwd: project });
}

/** Reads the staged project and returns identity problems. */
export function verifyStagedIdentity(project, inputs, manifest) {
  const problems = [];
  const pkg = readJson(path.join(project, 'package.json'));
  if (pkg.name !== inputs.packageName)
    problems.push(`package.json name is ${pkg.name}`);
  const document = readJson(path.join(project, 'openapi.json'));
  if (document.info?.title !== inputs.displayName) {
    problems.push(
      `openapi.json title is ${JSON.stringify(document.info?.title)}`,
    );
  }
  const compose = readFileSync(path.join(project, 'compose.yaml'), 'utf8');
  if (!compose.includes(`name: ${inputs.packageName}`))
    problems.push('compose.yaml project name');
  if (!compose.includes(`POSTGRES_DB:-${inputs.databaseName}}`))
    problems.push('compose.yaml database name');
  const identity = readFileSync(
    path.join(project, manifest.identity.file),
    'utf8',
  );
  const expectedBase =
    inputs.problemTypeBaseUrl === null
      ? 'undefined'
      : `'${inputs.problemTypeBaseUrl}'`;
  if (
    !identity
      .replace(/\s+/g, ' ')
      .includes(`PROBLEM_TYPE_BASE_URL: string | undefined = ${expectedBase};`)
  ) {
    problems.push(`${manifest.identity.file}: PROBLEM_TYPE_BASE_URL`);
  }
  return problems;
}

/** Finds leftovers of removed modules and of the starter identity. */
export function findResidue(project, { manifest, removed, inputs }) {
  const isSetupOnly = isUnder(manifest.setupOnly.paths);
  const patterns = removed.flatMap((name) =>
    (manifest.modules[name].residue ?? []).map((text) => [
      text,
      `removed module ${name}`,
    ]),
  );
  const { identity } = manifest;
  if (inputs.displayName !== identity.displayName)
    patterns.push([identity.displayName, 'starter identity']);
  if (inputs.databaseName !== identity.databaseName)
    patterns.push([identity.databaseName, 'starter identity']);
  const findings = [];
  // The lockfile names optional peers of kept packages, so it is checked for direct
  // dependencies instead of text.
  const lockFile = path.join(project, 'package-lock.json');
  const root = readJson(lockFile).packages?.[''] ?? {};
  const direct = { ...root.dependencies, ...root.devDependencies };
  for (const name of removed) {
    for (const dependency of manifest.modules[name].packages ?? []) {
      if (dependency in direct) {
        findings.push(
          `package-lock.json: "${dependency}" is still a direct dependency`,
        );
      }
    }
  }
  const document = readJson(path.join(project, 'openapi.json'));
  const tags = new Set(
    Object.values(document.paths).flatMap((item) =>
      Object.values(item).flatMap((operation) => operation.tags ?? []),
    ),
  );
  for (const name of removed) {
    for (const tag of manifest.modules[name].openapiTags ?? []) {
      if (tags.has(tag))
        findings.push(`openapi.json: tag "${tag}" of removed module ${name}`);
    }
  }
  for (const file of walk(project)) {
    if (!isTextFile(file) || isSetupOnly(file) || file === 'package-lock.json')
      continue;
    const text = removeSetupBlocks(
      readFileSync(path.join(project, file), 'utf8'),
    );
    for (const [pattern, kind] of patterns) {
      if (text.includes(pattern))
        findings.push(`${file}: "${pattern}" (${kind})`);
    }
    if (/@module\b/.test(text))
      findings.push(`${file}: leftover @module marker`);
  }
  return findings;
}

async function stepVerifyStaging(project, context) {
  step(6, 'Validate the staged project');
  try {
    await runStreaming(npmCommand, ['run', 'validate'], {
      cwd: project,
      operation: 'Verify staged project',
    });
  } catch (error) {
    throw new StepError(6, 'npm run validate failed in staging', error.output);
  }
  const problems = [
    ...verifyStagedIdentity(project, context.inputs, context.manifest),
    ...findResidue(project, context),
  ];
  if (problems.length > 0) {
    throw new StepError(
      6,
      `Staged project checks failed:\n  - ${problems.join('\n  - ')}`,
    );
  }
  log('validate passed; identity and module removal verified');
}

async function stepApply(root, project, record) {
  step(7, 'Apply to the working tree');
  const tracked = run('git', ['ls-files', '-z'], { cwd: root })
    .split('\0')
    .filter(Boolean);
  const staged = new Set(listProjectFiles(project));
  for (const file of tracked) {
    if (!staged.has(file) && existsSync(path.join(root, file))) {
      unlinkSync(path.join(root, file));
      removeEmptyParents(root, file);
    }
  }
  for (const file of staged) {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(path.join(project, file), target);
    chmodSync(target, statSync(path.join(project, file)).mode);
  }
  log('Files applied; ignored local files (such as .env) were left in place');
  await runStreaming(npmCommand, ['ci', '--no-audit', '--no-fund'], {
    operation: 'Install project dependencies',
    cwd: root,
  });
  writeJson(path.join(root, MARKER_FILE), record);
  log(`Wrote ${MARKER_FILE}`);
}

async function stepCleanup(root, manifest) {
  step(8, 'Remove setup-only files');
  const leftovers = [];
  for (const file of manifest.setupOnly.paths) {
    try {
      rmSync(path.join(root, file), { recursive: true, force: true });
    } catch {
      leftovers.push(file);
    }
  }
  const pkgFile = path.join(root, 'package.json');
  const pkg = readJson(pkgFile);
  for (const script of manifest.setupOnly.scripts) delete pkg.scripts[script];
  writeJson(pkgFile, pkg);
  transformTextFiles(root, (text) => removeSetupBlocks(text));
  await runStreaming(
    npxCommand,
    ['prettier', '--write', '--log-level', 'warn', '.'],
    {
      cwd: root,
    },
  );
  await runStreaming(npmCommand, ['run', 'lint'], { cwd: root });
  await runStreaming(npmCommand, ['run', 'typecheck'], { cwd: root });
  return leftovers;
}

function printRecovery() {
  console.error(`
[init] The working tree was clean and committed before step 7, so every change is visible
with "git status". To return to HEAD, review and run these commands yourself:

  git restore --source=HEAD --staged --worktree -- .
  git clean -nd     # preview the untracked files that would be removed
  git clean -fd     # remove them

Then run "npm run init" again.`);
}

/** Creates the local .env (ignored by Git) unless one exists; failures only cost a hint. */
async function prepareLocalEnv(root) {
  const envFile = path.join(root, '.env');
  if (existsSync(envFile))
    return { created: false, apiPort: undefined, notes: [] };
  try {
    const example = readFileSync(path.join(root, '.env.example'), 'utf8');
    const result = await createEnv(example);
    writeFileSync(envFile, result.text, { flag: 'wx', mode: 0o600 });
    return { created: true, ...result };
  } catch (error) {
    return {
      created: false,
      apiPort: undefined,
      notes: [`.env was not created: ${error.message}`],
    };
  }
}

/** The commands that take a fresh project to a running API, in order. */
export function nextSteps(kept, env) {
  const port = env.apiPort ?? LOCAL_API_PORT;

  const lines = [
    env.created
      ? `Created .env with generated local secrets (ignored by Git). API port: ${port}.`
      : '.env was not created: run "npm run setup" in the project.',
    ...env.notes,
    '',
    'Next steps',
    '  nvm use                               # Node.js version from .nvmrc (or fnm use / volta)',
    `  Start Docker with Compose v2 for PostgreSQL${kept.includes('redis') ? ' and Redis' : ''}.`,
    `  npm run dev                     # http://127.0.0.1:${port}/docs`,
    '  Try GET /health/ready in the API docs.',
    ...(kept.includes('users') ? ['  Register with POST /v1/users.'] : []),
    ...(kept.includes('auth')
      ? [
          '  POST /v1/auth/sessions returns an access token. Use Authorize to try GET /v1/users/me.',
        ]
      : []),
    '  Create a note with POST /v1/notes.',
    ...(kept.includes('rbac')
      ? [
          '  In another terminal run node scripts/demo-admin.mjs to try GET /v1/admin/users as a temporary admin. A regular account receives 403.',
        ]
      : []),
    ...(kept.includes('queue')
      ? [
          '  POST /v1/note-reports queues a job. Check its ID with GET /v1/note-reports/{id}.',
        ]
      : []),
    ...(kept.includes('telemetry')
      ? [
          '  Trace export requires an OpenTelemetry collector and starts disabled.',
        ]
      : []),
    '  To stop the services after development, run docker compose stop.',
    '',
  ];
  return lines.join('\n');
}

export async function main(
  argv = process.argv.slice(2),
  { cwd = process.cwd() } = {},
) {
  const args = parseArgs(
    argv.filter((arg) => arg !== '--verbose' && arg !== '--plain'),
  );
  if (argv.includes('--plain')) process.env.TAMSON_PLAIN = '1';
  if (argv.includes('--verbose')) process.env.TAMSON_VERBOSE = '1';
  if (args.help) {
    console.log(
      'Usage: npm run init [-- --config <file>] [--yes] [--dry-run] [--verbose] [--plain] [--keep-staging]',
    );
    return 0;
  }
  welcome();
  const root = run('git', ['rev-parse', '--show-toplevel'], { cwd });
  const manifest = readJson(path.join(root, MANIFEST));
  const prompter = args.config ? undefined : createPrompter();
  let inputs;
  try {
    inputs = args.config
      ? deriveInputs(readJson(path.resolve(cwd, args.config)))
      : await promptInputs(manifest, prompter);
  } catch (error) {
    prompter?.close();
    if (!(error instanceof PromptCancelled)) throw error;
    log('Cancelled; nothing was changed.');
    return 1;
  }

  let staging;
  let applied = false;
  try {
    const plan = stepValidate(inputs, manifest);
    if (!nested() || verbose())
      console.log(
        projectSummary({
          ...inputs,
          profile: plan.profile,
          features: plan.kept.map((name) => manifest.modules[name].title),
          extras: [
            'Services: PostgreSQL' +
              (plan.kept.includes('redis') ? ' and Redis' : ''),
          ],
        }),
      );
    step(2, 'Verify workspace safety');
    const head = verifyWorkspaceSafety(root);
    if (args.dryRun) {
      log('Dry run: steps 1-2 passed; nothing was written.');
      return 0;
    }
    if (prompter && !args.yes) {
      const proceed = await prompter
        .confirm('Create the project with this plan?')
        .catch(() => false);
      if (!proceed) {
        log('Cancelled; nothing was changed.');
        return 1;
      }
    }
    prompter?.close();
    const starterPkg = readJson(path.join(root, 'package.json'));
    const staged = stepStage(root, head, inputs, plan, manifest);
    staging = staged.staging;
    await stepDependencies(staged.project).catch((error) => {
      throw new StepError(4, 'Dependency reconciliation failed', error.output);
    });
    await stepRegenerate(staged.project, plan, manifest).catch((error) => {
      throw new StepError(
        5,
        'Regenerating the staged artifacts failed',
        error.output,
      );
    });
    await stepVerifyStaging(staged.project, {
      manifest,
      removed: plan.removed,
      inputs,
    });
    const record = {
      starter: manifest.starter,
      starterVersion: `${starterPkg.version}+${head.slice(0, 12)}`,
      standardsVersion: manifest.standardsVersion,
      profile: plan.profile,
      modules: plan.kept,
    };
    verifyWorkspaceSafety(root, head);
    applied = true;
    await stepApply(root, staged.project, record);
    applied = false;
    const leftovers = await stepCleanup(root, manifest).catch((error) => {
      console.error(
        `[init] Step 8 check failed after completion was recorded:\n${error.output ?? error.message}`,
      );
      return manifest.setupOnly.paths.filter((file) =>
        existsSync(path.join(root, file)),
      );
    });
    if (leftovers.length > 0)
      log(`Delete these setup-only files by hand: ${leftovers.join(', ')}`);
    const env = await prepareLocalEnv(root);
    finishSetup(inputs.displayName, plan.profile, nextSteps(plan.kept, env));
    return 0;
  } catch (error) {
    const number = error instanceof StepError ? error.step : '?';
    console.error(`\n[init] Failed at step ${number}: ${error.message}`);
    if (error.output)
      console.error(error.output.split('\n').slice(-40).join('\n'));
    if (applied) printRecovery();
    else
      console.error(
        '[init] The working tree was not changed. Fix the cause and run "npm run init" again.',
      );
    return 1;
  } finally {
    prompter?.close();
    if (staging && !args.keepStaging)
      rmSync(staging, { recursive: true, force: true });
    else if (staging) log(`Staging kept at ${staging}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
