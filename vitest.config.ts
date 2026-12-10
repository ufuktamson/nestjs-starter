import { existsSync } from 'node:fs';

import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

import { testServiceEnv } from './test/support/services.js';

// Local development keeps service URLs in .env; existing variables (CI) take precedence.
if (existsSync('.env')) process.loadEnvFile('.env');
const services = testServiceEnv(process.env);
const serviceEnv = {
  ...services.env,
  MISSING_SERVICES: services.missing.join(', '),
};

// Integration and e2e tests share one database: their files run one at a time and the projects
// run one after the other (groupOrder), each test file resetting the tables it uses.
export default defineConfig({
  // The build's .swcrc excludes test files, so tests get the same options inline.
  plugins: [
    swc.vite({
      swcrc: false,
      jsc: {
        parser: { syntax: 'typescript', decorators: true },
        transform: {
          legacyDecorator: true,
          decoratorMetadata: true,
          useDefineForClassFields: false,
        },
        target: 'es2023',
        keepClassNames: true,
      },
      module: { type: 'es6' },
    }),
  ],
  test: {
    globalSetup: ['test/support/global-setup.ts'],
    restoreMocks: true,
    unstubEnvs: true,
    coverage: {
      provider: 'v8',
      include: [
        'src/core/**/*.ts',
        'src/modules/**/*.ts',
        'src/integrations/**/*.ts',
      ],
      exclude: ['**/*.spec.ts', '**/*.int-spec.ts', '**/index.ts'],
      thresholds: { lines: 80, branches: 80 },
      reporter: ['text-summary', 'html'],
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.spec.ts', 'test/unit/**/*.spec.ts'],
          env: { NODE_ENV: 'test', LOG_LEVEL: 'silent' },
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['src/**/*.int-spec.ts'],
          env: serviceEnv,
          fileParallelism: false,
          testTimeout: 20_000,
          hookTimeout: 30_000,
          sequence: { groupOrder: 1 },
        },
      },
      {
        extends: true,
        test: {
          name: 'e2e',
          include: ['test/e2e/**/*.e2e-spec.ts'],
          env: serviceEnv,
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
          sequence: { groupOrder: 2 },
        },
      },
    ],
  },
});
