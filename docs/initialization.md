# Initialization

`npm run init` turns this starter into a project: it writes the identity, removes the optional modules you do not keep, regenerates what depends on them and validates the result before touching your working tree. Lifecycle and rules: engineering-standards `docs/process/project-initialization.md` (stage, verify, apply).

The staged source comes from the commit checked at startup. Before applying the verified
result, initialization checks that HEAD still matches and the working tree is still clean,
including untracked files. Intervening edits cause it to stop before applying staged changes.

## Inputs

| Input                | Rule                                                                                             | Written to                                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `displayName`        | 1–30 characters, no control characters, quotes or backslashes                                    | OpenAPI title (`src/core/openapi/api-info.ts`), README title                                   |
| `packageName`        | Lowercase kebab-case npm name                                                                    | `package.json`, Compose project name, JWT issuer and audience defaults, telemetry service name |
| `description`        | One sentence                                                                                     | `package.json`, README                                                                         |
| `copyrightHolder`    | Free text                                                                                        | `LICENSE`                                                                                      |
| `databaseName`       | Unquoted PostgreSQL identifier, not ending in `_test`                                            | Compose `POSTGRES_DB` default, `.env.example`                                                  |
| `problemTypeBaseUrl` | `null` (`about:blank`) or an http(s) URL without a trailing slash, query or fragment             | `PROBLEM_TYPE_BASE_URL` default in `api-info.ts`                                               |
| `modules`            | Keys of `starter.modules.json`; `auth` needs `users`, `rbac` needs `auth`, `queue` needs `redis` | Modules to keep                                                                                |

```sh
npm run init                                              # interactive
npm run init -- --config init.json                        # non-interactive
npm run init -- --config init.json --dry-run              # checks and plan only
```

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
3. A copy of `HEAD` is staged in the temporary directory. Unselected modules lose their directories, Prisma schema files, seeds, tests, docs, packages, environment variables, Compose services and every line or block tagged `@module <name>`. Setup-only files (this document, the init script and its tests, `starter.modules.json`, `.github/ci/`), the `init` script and `@setup` blocks are removed from the copy too, so it is exactly the project you get.
4. `npm install` reconciles the lockfile (and `allowScripts`); `npm ci` proves it.
5. When a module with Prisma models was removed, the migration history is replaced by one baseline migration generated from the remaining schema (`prisma migrate diff --from-empty`). `openapi.json` is regenerated.
6. `npm run validate` runs on the staged copy, followed by identity and residue checks (removed modules' names, packages, OpenAPI tags and leftover markers).
7. The staged result replaces your tracked files (ignored files such as `.env` stay), `npm ci` runs and `.starter-kit.json` records the starter version, standards version, profile and modules.
8. Leftover setup-only files are removed from the working tree, then Prettier, lint and typecheck run once more.

Nothing is committed, and no database is touched: after initialization, run `docker compose up -d`, `npm run db:migrate`, `npm run test:coverage` and `npm run test:e2e`, then commit.
