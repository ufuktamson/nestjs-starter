// Initialization input rules (engineering-standards: project-initialization.md, "Common inputs"
// and "Next.js and NestJS"). Node.js built-ins only.

const PACKAGE_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// An unquoted PostgreSQL identifier: lowercase, starts with a letter, at most 63 bytes.
const DATABASE_NAME = /^[a-z][a-z0-9_]{0,62}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

export function validatePackageName(value) {
  if (
    typeof value !== 'string' ||
    !PACKAGE_NAME.test(value) ||
    value.length > 214
  ) {
    return [
      'packageName must be a lowercase kebab-case npm name, at most 214 characters',
    ];
  }
  return [];
}

export function validateDisplayName(value) {
  if (typeof value !== 'string' || value.length === 0)
    return ['displayName is required'];
  const problems = [];
  if ([...value].length > 30)
    problems.push('displayName must be at most 30 characters');
  if (CONTROL.test(value))
    problems.push('displayName must not contain control characters');
  if (value.trim() !== value)
    problems.push('displayName must not start or end with spaces');
  if (/['\\`]/.test(value))
    problems.push("displayName must not contain ', \\ or `");
  return problems;
}

export function validateDatabaseName(value) {
  if (typeof value !== 'string' || !DATABASE_NAME.test(value)) {
    return [
      'databaseName must be a lowercase PostgreSQL identifier: a letter, then a-z, 0-9 or _, at most 63 characters',
    ];
  }
  if (value.endsWith('_test'))
    return ['databaseName must not end in _test (reserved for tests)'];
  return [];
}

/**
 * Base URL of Problem Details `type` URIs: null for `about:blank`, otherwise an absolute http(s)
 * URL without credentials, query, fragment or trailing slash (the same rule as
 * PROBLEM_TYPE_BASE_URL).
 */
export function validateProblemTypeBaseUrl(value) {
  if (value === null) return [];
  if (typeof value !== 'string' || value === '') {
    return ['problemTypeBaseUrl must be null or an absolute http(s) URL'];
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    return [
      'problemTypeBaseUrl must be an absolute URL such as https://errors.example.com/problems',
    ];
  }
  const problems = [];
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    problems.push('problemTypeBaseUrl must use https or http');
  }
  if (url.username || url.password)
    problems.push('problemTypeBaseUrl must not contain credentials');
  if (url.search || url.hash || value.endsWith('/') || /[\s'\\`]/.test(value)) {
    problems.push(
      'problemTypeBaseUrl must not end with a slash or contain a query, fragment or quotes',
    );
  }
  return problems;
}

/** Validates every init input. Returns { problems, warnings }. */
export function validateInputs(inputs) {
  const problems = [
    ...validatePackageName(inputs.packageName),
    ...validateDisplayName(inputs.displayName),
    ...validateDatabaseName(inputs.databaseName),
    ...validateProblemTypeBaseUrl(inputs.problemTypeBaseUrl ?? null),
  ];
  if (
    typeof inputs.description !== 'string' ||
    inputs.description.trim() === ''
  ) {
    problems.push('description is required (one sentence)');
  }
  if (
    typeof inputs.copyrightHolder !== 'string' ||
    inputs.copyrightHolder.trim() === ''
  ) {
    problems.push('copyrightHolder is required');
  }
  if (!Array.isArray(inputs.modules))
    problems.push('modules must be a list (possibly empty)');
  const warnings = [];
  if (
    typeof inputs.problemTypeBaseUrl === 'string' &&
    inputs.problemTypeBaseUrl.startsWith('http:')
  ) {
    warnings.push(
      'problemTypeBaseUrl uses http; published problem types should use https',
    );
  }
  return { problems, warnings };
}
