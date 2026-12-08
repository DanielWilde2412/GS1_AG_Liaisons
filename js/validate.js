// Validation for data/liaisons.jsonld, shared by the editor (before each save)
// and by CI (scripts/check-data.js). No dependencies, runs in browsers and Node.
//
// It does two things:
//   1. checkSchema(): applies data/liaisons.schema.json. Only the JSON Schema
//      keywords that schema uses are supported; any other keyword throws, so a
//      later schema change can never be silently ignored.
//   2. checkIntegrity(): the cross-references JSON Schema cannot express.
//
// Each problem is { level: 'error' | 'warning', path, message }.

const SUPPORTED = new Set([
  '$schema', '$id', 'title', 'description', '$defs', '$ref',
  'type', 'const', 'enum', 'pattern', 'minLength', 'format', 'minimum',
  'required', 'properties', 'additionalProperties', 'items', 'minItems',
]);

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (Number.isInteger(v)) return 'integer';
  return typeof v;
}

function isDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function isUri(s) {
  try { return Boolean(new URL(s).protocol); } catch { return false; }
}

function resolveRef(root, ref) {
  if (!ref.startsWith('#/')) throw new Error(`Unsupported $ref ${ref}`);
  return ref.slice(2).split('/').reduce((node, key) => {
    if (!node || !(key in node)) throw new Error(`Unresolvable $ref ${ref}`);
    return node[key];
  }, root);
}

function show(v) {
  return JSON.stringify(v);
}

// Plain-language explanations for the schema's patterns.
const PATTERN_HINTS = {
  '^https://': 'must be a web address starting with https://',
  '^#[a-z0-9]+(-[a-z0-9]+)*$': 'must be an id such as #mark-harrison (lower-case letters, digits and single hyphens)',
  '^\\S(.*\\S)?$': 'must not start or end with a space',
};

export function checkSchema(data, schema) {
  const problems = [];
  const err = (path, message) => problems.push({ level: 'error', path: path || '/', message });

  function walk(value, node, path) {
    for (const key of Object.keys(node)) {
      if (!SUPPORTED.has(key)) throw new Error(`Schema keyword "${key}" is not supported by js/validate.js`);
    }
    if (node.$ref) return walk(value, resolveRef(schema, node.$ref), path);

    if ('const' in node && value !== node.const) {
      return err(path, `must be ${show(node.const)}, found ${show(value)}`);
    }
    if (node.enum && !node.enum.includes(value)) {
      return err(path, `must be one of ${node.enum.map(show).join(', ')}, found ${show(value)}`);
    }
    if (node.type) {
      const t = typeOf(value);
      const ok = t === node.type || (node.type === 'number' && t === 'integer');
      if (!ok) return err(path, `must be ${node.type}, found ${t}`);
    }

    if (typeof value === 'string') {
      if (node.minLength !== undefined && value.length < node.minLength) err(path, 'must not be empty');
      else if (node.pattern && !new RegExp(node.pattern, 'u').test(value)) {
        err(path, `${show(value)} ${PATTERN_HINTS[node.pattern] || `does not match the expected pattern ${node.pattern}`}`);
      }
      if (node.format === 'date' && !isDate(value)) err(path, `${show(value)} is not a date in the form YYYY-MM-DD`);
      if (node.format === 'uri' && !isUri(value)) err(path, `${show(value)} is not a valid URL`);
    }
    if (typeof value === 'number' && node.minimum !== undefined && value < node.minimum) {
      err(path, `must be at least ${node.minimum}, found ${value}`);
    }

    if (Array.isArray(value)) {
      if (node.minItems !== undefined && value.length < node.minItems) {
        err(path, `must have at least ${node.minItems} item(s)`);
      }
      if (node.items) value.forEach((item, i) => walk(item, node.items, `${path}/${i}`));
    }

    if (typeOf(value) === 'object') {
      for (const key of node.required || []) {
        if (!(key in value)) err(path, `is missing required property "${key}"`);
      }
      const props = node.properties || {};
      for (const [key, v] of Object.entries(value)) {
        if (props[key]) walk(v, props[key], `${path}/${key}`);
        else if (node.additionalProperties === false) err(`${path}/${key}`, `unknown property "${key}"`);
      }
    }
  }

  walk(data, schema, '');
  return problems;
}

export function checkIntegrity(data) {
  const problems = [];
  const add = (level, path, message) => problems.push({ level, path, message });
  const people = Array.isArray(data?.people) ? data.people : [];
  const groups = Array.isArray(data?.workGroups) ? data.workGroups : [];

  const personIds = new Map();
  const personNames = new Map();
  people.forEach((p, i) => {
    if (!p || typeof p !== 'object') return;
    if (personIds.has(p['@id'])) add('error', `/people/${i}/@id`, `duplicate person id ${p['@id']}`);
    else personIds.set(p['@id'], i);
    const name = typeof p.name === 'string' ? p.name.trim().toLowerCase() : '';
    if (name && personNames.has(name)) add('warning', `/people/${i}/name`, `"${p.name}" is listed more than once`);
    else if (name) personNames.set(name, i);
  });

  const groupIds = new Set();
  const positions = new Map();
  const used = new Set();
  groups.forEach((g, i) => {
    if (!g || typeof g !== 'object') return;
    const at = `/workGroups/${i}`;
    if (groupIds.has(g['@id'])) add('error', `${at}/@id`, `duplicate work group id ${g['@id']}`);
    else groupIds.add(g['@id']);
    if (personIds.has(g['@id'])) add('error', `${at}/@id`, `${g['@id']} is also used as a person id`);

    if (Number.isInteger(g.position)) {
      if (positions.has(g.position)) {
        add('error', `${at}/position`, `position ${g.position} is also used by ${positions.get(g.position)}`);
      } else positions.set(g.position, g['@id']);
    }

    const liaisons = Array.isArray(g.liaisons) ? g.liaisons : [];
    if (g.status === 'active' && liaisons.length === 0) {
      add('warning', `${at}/liaisons`, `active group "${g.alternateName || g.name}" has no liaison`);
    }
    const seen = new Set();
    liaisons.forEach((l, j) => {
      const ref = l?.member?.['@id'];
      if (typeof ref !== 'string') return;
      used.add(ref);
      if (!personIds.has(ref)) add('error', `${at}/liaisons/${j}/member/@id`, `${ref} is not in the people list`);
      const key = `${ref}|${l.scope || ''}`;
      if (seen.has(key)) add('error', `${at}/liaisons/${j}`, `${ref} is listed twice with the same scope`);
      seen.add(key);
    });
  });

  for (const [id, i] of personIds) {
    if (!used.has(id)) add('warning', `/people/${i}`, `${id} is not a liaison for any work group`);
  }
  return problems;
}

export function validateDataset(data, schema) {
  const problems = [...checkSchema(data, schema), ...checkIntegrity(data)];
  return {
    valid: !problems.some(p => p.level === 'error'),
    errors: problems.filter(p => p.level === 'error'),
    warnings: problems.filter(p => p.level === 'warning'),
  };
}
