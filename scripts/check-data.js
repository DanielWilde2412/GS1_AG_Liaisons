// Validates data/liaisons.jsonld against data/liaisons.schema.json and the
// cross-reference rules in js/validate.js. Used by CI and before committing.
//
// Usage: node scripts/check-data.js [path/to/liaisons.jsonld]
// Exit code: 0 = valid (warnings allowed), 1 = errors found.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateDataset } from '../js/validate.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataPath = path.resolve(process.argv[2] || path.join(root, 'data', 'liaisons.jsonld'));
const schema = JSON.parse(fs.readFileSync(path.join(root, 'data', 'liaisons.schema.json'), 'utf8'));

let data;
try {
  data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
} catch (e) {
  console.error(`ERROR: ${dataPath} is not valid JSON: ${e.message}`);
  process.exit(1);
}

const { valid, errors, warnings } = validateDataset(data, schema);
for (const p of errors) console.error(`ERROR   ${p.path}: ${p.message}`);
for (const p of warnings) console.warn(`WARNING ${p.path}: ${p.message}`);

const groups = Array.isArray(data.workGroups) ? data.workGroups.length : 0;
const people = Array.isArray(data.people) ? data.people.length : 0;
console.log(`${path.relative(root, dataPath)}: ${groups} work groups, ${people} people, ` +
  `${errors.length} error(s), ${warnings.length} warning(s)`);
process.exit(valid ? 0 : 1);
