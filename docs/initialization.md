# Initialization

Use `npm run init -- --plain` for numbered menus and unstyled output. Add
`--verbose` for diagnostics. The review shows the code owner, profile and included features.

`npm run init` turns this starter into a project: it writes the identity, removes the optional modules you do not keep, regenerates what depends on them and validates the result before touching your working tree. Lifecycle and rules: engineering-standards `docs/process/project-initialization.md` (stage, verify, apply).

The staged source comes from the commit checked at startup. Before applying the verified
result, initialization checks that HEAD still matches and the working tree is still clean,
including untracked files. Intervening edits cause it to stop before applying staged changes.

## Inputs

| Input                | Rule                                                                                              | Written to                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `displayName`        | 1–30 characters, no control characters, quotes or backslashes                                     | OpenAPI title (`src/core/openapi/api-info.ts`), README title                                   |
| `packageName`        | Lowercase kebab-case npm name; derived from `displayName` when omitted                            | `package.json`, Compose project name, JWT issuer and audience defaults, telemetry service name |
| `description`        | One sentence                                                                                      | `package.json`, README                                                                         |
| `copyrightHolder`    | Free text                                                                                         | `LICENSE`                                                                                      |
| `databaseName`       | Unquoted PostgreSQL identifier, not ending in `_test`; derived from `packageName` when omitted    | Compose `POSTGRES_DB` default, `.env.example`                                                  |
| `problemTypeBaseUrl` | `null` (`about:blank`, the default) or an http(s) URL without a trailing slash, query or fragment | `PROBLEM_TYPE_BASE_URL` default in `api-info.ts`                                               |
| `modules`            | Keys of `starter.modules.json`; `auth` needs `users`, `rbac` needs `auth`, `queue` needs `redis`  | Modules to keep                                                                                |

```sh
npm run init                                              # interactive
npm run init -- --config init.json                        # non-interactive
npm run init -- --config init.json --dry-run              # checks and plan only
```

The interactive run asks for the project name, a description (suggested), the copyright holder (never suggested: it is a legal statement) and a profile: **Recommended** (the modules marked `recommended` in `starter.modules.json`: accounts, sign-in, roles, tracing), **Full**, **Minimal** or **Custom**. Custom shows each feature with its description; selecting one also selects what it needs, and removing one removes what needs it. The npm package and database names are derived from the project name and can be reviewed under "Technical settings", where Problem Details is explained. Each answer is checked as it is given. On a terminal, menus use the arrow keys; without one (piped answers), each answer is a line and menus take option numbers. In a config file, `packageName`, `databaseName` and `problemTypeBaseUrl` may be omitted and are derived the same way; given values always win.

After a successful run, `.env` is created with generated local secrets and free ports (`npm run setup`, which stays in the project), and the next steps are printed.

Example `init.json` for the minimal profile (`.github/ci/init-minimal.json` is the one CI uses):

```json
{
  "displayName": "Acme Inventory API",
  "packageName": "acme-inventory",
  "description": "Inventory service for Acme warehouses.",
  "copyrightHolder": "Acme Ltd.",
  "databaseName": "acme_inventory",
  "problemTypeBaseUrl": "https://errors.acme.example/problems",
  "modules": []
}
```

## What happens

1. Inputs, Node.js and tools are checked; the plan is printed.
2. The tree must be committed and clean (untracked files included) and not initialized before.
3. A copy of `HEAD` is staged in the temporary directory. Unselected modules lose their directories, Prisma schema files, seeds, tests, docs, packages, environment variables, Compose services and every line or block tagged `@module <name>`. Setup-only files (this document, the init script and its tests, the module matrix check, `starter.modules.json`, `.github/ci/`), the `init` and `check:modules` scripts and `@setup` blocks are removed from the copy too, so it is exactly the project you get.
4. `npm install` reconciles the lockfile (and `allowScripts`); `npm ci` proves it.
5. When a module with Prisma models was removed, the migration history is replaced by one baseline migration generated from the remaining schema (`prisma migrate diff --from-empty`). `openapi.json` is regenerated.
6. `npm run validate` runs on the staged copy, followed by identity and residue checks (removed modules' names, packages, OpenAPI tags and leftover markers).
7. The staged result replaces your tracked files (ignored files such as `.env` stay), `npm ci` runs and `.starter-kit.json` records the starter version, standards version, profile and modules.
8. Leftover setup-only files are removed from the working tree, then Prettier, lint and typecheck run once more.

Initialization leaves the database untouched. Start Docker with Compose v2 and run `npm run dev`. This starts the selected local services, applies migrations and prints the Swagger URL. For release checks, stop the API, leave its services running and run `npm run test:coverage` and `npm run test:e2e`.

## Module selections

Any selection that keeps each module's dependencies is supported: 24 of the 64 subsets. Initialization rejects the others in step 1 and names the fix, for example `Module "auth" requires "users": keep "users" too, or remove "auth"`; unknown and repeated names are rejected too.

`npm run check:modules` (starter only) checks all 24 without installing anything: each selection is staged exactly as step 3 stages it, linked to this checkout's `node_modules`, and run through Prisma client generation, Prettier, lint, typecheck, Knip, `prisma validate`, the unit tests and the residue check. Steps 4 and 5 (install, baseline migration, `openapi.json`), the build and the database-backed tests are left to the full initializer, which CI runs for the full and minimal profiles. CI runs the matrix after `npm run validate`; `-- --only users,auth` checks one selection and `-- --jobs 4` sets the parallelism (default 3).

A module's `index.ts` is its public API. An export that only another optional module imports carries that module's tag (`// @module auth`), so Knip keeps reporting unused exports in every selection; a symbol only re-exported for such a module is exported with a tagged `export { name };` line.
