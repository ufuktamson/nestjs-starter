import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  deriveInputs,
  toDatabaseName,
  toPackageName,
  validateDatabaseName,
  validateDisplayName,
  validateInputs,
  validatePackageName,
  validateProblemTypeBaseUrl,
} from './inputs.mjs';

const valid = {
  packageName: 'acme-api',
  displayName: 'Acme API',
  description: 'The Acme API.',
  copyrightHolder: 'Acme Ltd.',
  databaseName: 'acme_api',
  problemTypeBaseUrl: 'https://errors.acme.example/problems',
  modules: [],
};

describe('init inputs', () => {
  it('accepts a complete, valid set', () => {
    assert.deepEqual(validateInputs(valid), { problems: [], warnings: [] });
    assert.deepEqual(
      validateInputs({ ...valid, problemTypeBaseUrl: null }).problems,
      [],
    );
  });

  it('rejects invalid package and display names', () => {
    for (const name of [
      'Acme',
      'acme_api',
      '-acme',
      'acme--api',
      'a'.repeat(215),
    ]) {
      assert.equal(validatePackageName(name).length, 1, name);
    }
    assert.deepEqual(validateDisplayName('Acme Çalışma API'), []);
    for (const name of [
      '',
      ' Acme',
      'a'.repeat(31),
      'Acme\nAPI',
      "Acme's API",
    ]) {
      assert.ok(validateDisplayName(name).length > 0, name);
    }
  });

  it('accepts only unquoted PostgreSQL identifiers that are not test databases', () => {
    assert.deepEqual(validateDatabaseName('acme_api'), []);
    for (const name of [
      'Acme',
      '1acme',
      'acme-api',
      'a'.repeat(64),
      'acme_test',
      '',
    ]) {
      assert.equal(validateDatabaseName(name).length, 1, name);
    }
  });

  it('accepts a problem type base URL like PROBLEM_TYPE_BASE_URL', () => {
    assert.deepEqual(
      validateProblemTypeBaseUrl('https://errors.example.com'),
      [],
    );
    for (const url of [
      '',
      'errors.example.com',
      'ftp://errors.example.com',
      'https://errors.example.com/',
      'https://errors.example.com/p?x=1',
      'https://user:pw@errors.example.com',
      "https://errors.example.com/it's",
    ]) {
      assert.ok(validateProblemTypeBaseUrl(url).length > 0, url);
    }
    assert.deepEqual(
      validateInputs({
        ...valid,
        problemTypeBaseUrl: 'http://errors.example.com',
      }).warnings,
      [
        'problemTypeBaseUrl uses http; published problem types should use https',
      ],
    );
  });

  it('requires description, copyright holder and a module list', () => {
    const { problems } = validateInputs({
      ...valid,
      description: ' ',
      copyrightHolder: '',
      modules: 'all',
    });
    assert.equal(problems.length, 3);
  });
});

describe('derived defaults', () => {
  it('derives valid names from any project name, Turkish letters included', () => {
    for (const [name, pkg, db] of [
      ['Açık Envanter API', 'acik-envanter-api', 'acik_envanter_api'],
      ['Şirket İçi Ödeme', 'sirket-ici-odeme', 'sirket_ici_odeme'],
      ['123 Test', '123-test', 'db_123_test_db'],
    ]) {
      assert.equal(toPackageName(name), pkg);
      assert.equal(toDatabaseName(pkg), db);
      assert.deepEqual(validatePackageName(pkg), []);
      assert.deepEqual(validateDatabaseName(db), []);
    }
    assert.equal(toPackageName('!!!'), '');
  });

  it('fills only what a config file leaves out', () => {
    assert.deepEqual(deriveInputs({ displayName: 'Acme API' }), {
      displayName: 'Acme API',
      packageName: 'acme-api',
      databaseName: 'acme_api',
      problemTypeBaseUrl: null,
    });
    const explicit = {
      displayName: 'Acme API',
      packageName: 'acme-backend',
      databaseName: 'acme',
      problemTypeBaseUrl: 'https://errors.acme.dev',
    };
    assert.deepEqual(deriveInputs(explicit), explicit);
    assert.equal(
      deriveInputs({ packageName: 'acme-api' }).databaseName,
      'acme_api',
    );
  });
});
