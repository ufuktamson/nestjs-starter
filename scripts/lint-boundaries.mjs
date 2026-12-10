import { dirname, relative, resolve, sep } from 'node:path';

const source = resolve(import.meta.dirname, '../src');
const LAYERS = new Set(['core', 'modules', 'integrations', 'generated']);

function destination(filename, specifier) {
  return specifier.startsWith('.')
    ? resolve(dirname(filename), specifier)
    : null;
}

function layerOf(path) {
  const [first, unit, ...rest] = path;
  if (first === undefined || first === '..') return { layer: 'outside' };
  if (!LAYERS.has(first)) return { layer: 'root' };
  return {
    layer: first,
    unit,
    entry: rest.join('/').replace(/\.[cm]?[jt]s$/, ''),
  };
}

/**
 * Module boundaries (ADR-0005, blueprint): composition root → modules and integrations → core.
 * Core never imports modules, integrations or the root; modules never import integrations; a
 * module or integration is imported by others only through its index (the root may also load an
 * integration's `register` preload entry).
 */
export function isAllowed(fromPath, toPath) {
  const from = layerOf(fromPath);
  const to = layerOf(toPath);
  if (to.layer === 'generated' || to.layer === 'outside') return true;
  if (from.layer === 'core') return to.layer === 'core';
  if (to.layer === 'core') return true;
  if (to.layer === 'root') return from.layer === 'root';
  if (from.layer === to.layer && from.unit === to.unit) return true;
  if (from.layer === 'modules' && to.layer === 'integrations') return false;
  if (to.unit === undefined) return false;
  // The preload (src/instrument.ts) loads an integration's side-effect `register` entry.
  return (
    to.entry === '' ||
    to.entry === 'index' ||
    (from.layer === 'root' && to.entry === 'register')
  );
}

export const moduleBoundaries = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      boundary:
        'Import modules and integrations through their index and follow root → modules/integrations → core.',
    },
  },
  create(context) {
    const from = relative(source, context.filename).split(sep);
    function check(node) {
      const sourceNode = node.source;
      const specifier =
        sourceNode?.type === 'TemplateLiteral' &&
        sourceNode.expressions.length === 0
          ? sourceNode.quasis[0]?.value.cooked
          : sourceNode?.value;
      if (typeof specifier !== 'string') return;
      const target = destination(context.filename, specifier);
      if (target && !isAllowed(from, relative(source, target).split(sep))) {
        context.report({ node: sourceNode, messageId: 'boundary' });
      }
    }
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
      ImportExpression: check,
      TSImportType: check,
    };
  },
};
