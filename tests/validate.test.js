// Node tests for js/validate.js. Run with: node --test "tests/*.test.js"
// The seed file must pass; each broken sample is the seed with one thing broken.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateDataset, checkSchema } from '../js/validate.js';

const read = p => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const seed = read('./fixtures/liaisons.jsonld');
const schema = read('../data/liaisons.schema.json');

function broken(mutate) {
  const copy = structuredClone(seed);
  mutate(copy);
  return validateDataset(copy, schema);
}

function assertFails(result, pathFragment, messageFragment) {
  assert.equal(result.valid, false, 'expected the sample to be rejected');
  const hit = result.errors.find(e => e.path.includes(pathFragment) && e.message.includes(messageFragment));
  assert.ok(hit, `expected an error at ${pathFragment} mentioning "${messageFragment}", got:\n` +
    result.errors.map(e => `  ${e.path}: ${e.message}`).join('\n'));
}

test('seed data is valid with no warnings', () => {
  const r = validateDataset(seed, schema);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
});

test('seed data holds the 12 groups, 13 people and 17 liaisons from the December 2026 PDF', () => {
  assert.equal(seed.workGroups.length, 12);
  assert.equal(seed.people.length, 13);
  assert.equal(seed.workGroups.reduce((n, g) => n + g.liaisons.length, 0), 17);
  assert.equal(seed.workGroups.filter(g => g.groupType === 'SMG').length, 8);
  assert.equal(seed.workGroups.filter(g => g.groupType === 'MSWG').length, 4);
});

test('Peta Ding holds the GS1 Identification Standard sub-team scope', () => {
  const g = seed.workGroups.find(x => x['@id'] === '#id-aidc-smg');
  const peta = g.liaisons.find(l => l.member['@id'] === '#peta-ding');
  const eugen = g.liaisons.find(l => l.member['@id'] === '#eugen-sehorz');
  assert.equal(peta.scope, 'GS1 Identification Standard sub-team');
  assert.equal(eugen.scope, undefined);
});

// ---------- broken samples: structure ----------

test('rejects a missing required property', () => {
  assertFails(broken(d => { delete d.workGroups[0].name; }), '/workGroups/0', 'missing required property "name"');
});

test('rejects an unknown property (catches typos)', () => {
  assertFails(broken(d => { d.workGroups[0].grouptype = 'SMG'; }), '/workGroups/0/grouptype', 'unknown property');
});

test('rejects an unknown group type', () => {
  assertFails(broken(d => { d.workGroups[0].groupType = 'WG'; }), '/workGroups/0/groupType', 'must be one of');
});

test('rejects an unknown status', () => {
  assertFails(broken(d => { d.workGroups[0].status = 'closed'; }), '/workGroups/0/status', 'must be one of');
});

test('rejects a non-https link', () => {
  assertFails(broken(d => { d.workGroups[0].url = 'http://xchange.gs1.org/cr/gsmp/smg/gsmpidsmg'; }),
    '/workGroups/0/url', 'starting with https://');
});

test('rejects text that is not a URL', () => {
  assertFails(broken(d => { d.workGroups[0].subjectOf[0].url = 'https://'; }), '/subjectOf/0/url', 'not a valid URL');
});

test('rejects an impossible date', () => {
  assertFails(broken(d => { d.dateModified = '2026-02-30'; }), '/dateModified', 'YYYY-MM-DD');
});

test('rejects interim given as text instead of true/false', () => {
  assertFails(broken(d => { d.workGroups[4].liaisons[0].interim = 'yes'; }), '/liaisons/0/interim', 'must be boolean');
});

test('rejects a badly formed id', () => {
  assertFails(broken(d => { d.people[0]['@id'] = '#Eugen Sehorz'; }), '/people/0/@id', 'must be an id such as #mark-harrison');
});

test('rejects empty or padded names', () => {
  assertFails(broken(d => { d.people[0].name = ''; }), '/people/0/name', 'must not be empty');
  assertFails(broken(d => { d.people[0].name = ' Eugen Sehorz'; }), '/people/0/name', 'must not start or end with a space');
});

test('rejects a position of zero or a fraction', () => {
  assertFails(broken(d => { d.workGroups[0].position = 0; }), '/workGroups/0/position', 'at least 1');
  assertFails(broken(d => { d.workGroups[0].position = 1.5; }), '/workGroups/0/position', 'must be integer');
});

test('rejects a changed @context', () => {
  assertFails(broken(d => { d['@context'] = 'https://schema.org/'; }), '/@context', 'must be');
});

// ---------- broken samples: cross-references ----------

test('rejects a liaison pointing at someone not in the people list', () => {
  assertFails(broken(d => { d.workGroups[2].liaisons[0].member['@id'] = '#nobody'; }),
    '/workGroups/2/liaisons/0/member/@id', 'not in the people list');
});

test('rejects a duplicate person id', () => {
  assertFails(broken(d => { d.people.push({ '@id': '#mark-harrison', '@type': 'Person', name: 'Someone Else' }); }),
    '/people/13/@id', 'duplicate person id');
});

test('rejects a duplicate work group id', () => {
  assertFails(broken(d => { d.workGroups[1]['@id'] = d.workGroups[0]['@id']; }), '/workGroups/1/@id', 'duplicate work group id');
});

test('rejects two groups in the same position', () => {
  assertFails(broken(d => { d.workGroups[1].position = 1; }), '/workGroups/1/position', 'also used by #id-aidc-smg');
});

test('rejects the same person twice in one group with the same scope', () => {
  assertFails(broken(d => { d.workGroups[2].liaisons.push(structuredClone(d.workGroups[2].liaisons[0])); }),
    '/workGroups/2/liaisons/1', 'listed twice');
});

test('allows the same person twice in one group with different scopes', () => {
  const r = broken(d => {
    d.workGroups[2].liaisons.push({ '@type': 'Role', member: { '@id': '#mark-harrison' }, scope: 'Another sub-team' });
  });
  assert.equal(r.valid, true);
});

// ---------- warnings ----------

test('warns, but accepts, a person who covers no group', () => {
  const r = broken(d => { d.people.push({ '@id': '#new-person', '@type': 'Person', name: 'New Person' }); });
  assert.equal(r.valid, true);
  assert.ok(r.warnings.some(w => w.message.includes('#new-person is not a liaison')));
});

test('warns, but accepts, an active group with no liaison; a disbanded one is silent', () => {
  const active = broken(d => { d.workGroups[6].liaisons = []; d.people = d.people.filter(p => p['@id'] !== '#tom-eric-schmidt'); });
  assert.equal(active.valid, true);
  assert.ok(active.warnings.some(w => w.message.includes('has no liaison')));

  const disbanded = broken(d => {
    d.workGroups[6].status = 'disbanded';
    d.workGroups[6].liaisons = [];
    d.people = d.people.filter(p => p['@id'] !== '#tom-eric-schmidt');
  });
  assert.equal(disbanded.valid, true);
  assert.deepEqual(disbanded.warnings, []);
});

// ---------- the validator itself ----------

test('refuses a schema keyword it does not implement, rather than ignoring it', () => {
  assert.throws(() => checkSchema({}, { type: 'object', maxItems: 3 }), /not supported/);
});
