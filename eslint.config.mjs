// @ts-check
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

import { moduleBoundaries } from './scripts/lint-boundaries.mjs';

export default defineConfig(
  globalIgnores(['node_modules/', 'dist/', 'coverage/', 'src/generated/']),
  js.configs.recommended,
  {
    files: ['**/*.ts'],
    extends: [
      tseslint.configs.strictTypeChecked,
      tseslint.configs.stylisticTypeChecked,
    ],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
        // Constructor parameter types are runtime values for Nest's dependency injection.
        emitDecoratorMetadata: true,
        experimentalDecorators: true,
      },
    },
    rules: {
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // Nest modules and DTOs are classes with only decorators or static members.
      '@typescript-eslint/no-extraneous-class': [
        'error',
        { allowWithDecorator: true },
      ],
      // Response DTO classes only describe the OpenAPI schema; handlers return plain objects that
      // are serialized as JSON, and nothing relies on a DTO prototype.
      '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
    },
  },
  {
    files: ['src/**/*.ts'],
    plugins: { project: { rules: { 'module-boundaries': moduleBoundaries } } },
    rules: {
      'project/module-boundaries': 'error',
      'no-console': 'error',
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'env',
          message:
            'Read environment variables only in src/core/config or a module or integration config.ts.',
        },
      ],
    },
  },
  {
    // Configuration files are the only readers of process.env in src.
    files: [
      'src/core/config/**/*.ts',
      'src/modules/*/config.ts',
      'src/integrations/*/config.ts',
      'src/integrations/telemetry/register.ts', // @module telemetry
    ],
    rules: { 'no-restricted-properties': 'off' },
  },
  {
    files: ['**/*.spec.ts', 'test/**/*.ts', '*.config.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/unbound-method': 'off',
      'no-restricted-properties': 'off',
      'project/module-boundaries': 'off',
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: { globals: { ...globals.node } },
  },
  prettier,
);
