// Node tests for js/editing.js: every edit a co-chair can make, the change
// descriptions shown before saving, and layout-preserving serialisation.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../js/editing.js';
import { validateDataset } from '../js/validate.js';

const seedText = fs.readFileSync(new URL('./fixtures/liaisons.jsonld', import.meta.url), 'utf8');
const schema = JSON.parse(fs.readFileSync(new URL('../data/liaisons.schema.json', import.meta.url), 'utf8'));
const seed = JSON.parse(seedText);
const fresh = () => E.clone(seed);
const valid = d => assert.deepEqual(validateDataset(d, schema).errors, []);

// ---------- serialisation ----------

test('serialising unchanged data reproduces the file byte for byte', () => {
  assert.equal(E.serialise(seed, seedText), seedText);
});

test('serialise keeps a trailing newline only if the original had one', () => {
  assert.ok(!E.serialise(seed, seedText).endsWith('\n'));
  assert.ok(E.serialise(seed, seedText + '\n').endsWith('\n'));
});

test('a one-person edit changes only the lines involved', () => {
  const d = fresh();
  E.addLiaison(d, '#gpc-smg', '#mark-harrison');
  const hunks = E.lineDiff(seedText, E.serialise(d, seedText));
  const changed = hunks.flat().filter(l => l.type !== ' ');
  assert.equal(hunks.length, 1, 'one place in the file');
  assert.ok(changed.length <= 8, `expected a handful of changed lines, got ${changed.length}`);
  assert.ok(changed.some(l => l.text.includes('"#mark-harrison"')));
});

// ---------- ids ----------

test('slugify and uniqueId make readable, unique ids', () => {
  assert.equal(E.slugify('Tom Eric Schröder'), 'tom-eric-schroder');
  assert.equal(E.slugify('Images, Digital & Electronic Assets'), 'images-digital-and-electronic-assets');
  const d = fresh();
  assert.equal(E.uniqueId(d, 'Mark Harrison'), '#mark-harrison-2');
  assert.equal(E.uniqueId(d, 'New Person'), '#new-person');
});

// ---------- people ----------

test('add, rename and remove a person', () => {
  const d = fresh();
  const id = E.addPerson(d, '  Jane   Doe ');
  assert.equal(id, '#jane-doe');
  assert.equal(E.findPerson(d, id).name, 'Jane Doe');
  E.renamePerson(d, id, 'Jane Smith');
  assert.equal(E.findPerson(d, id).name, 'Jane Smith');
  assert.equal(E.findPerson(d, id)['@id'], '#jane-doe');
  E.removePerson(d, id);
  assert.equal(E.findPerson(d, id), undefined);
  valid(d);
});

test('renaming a person updates every group they cover', () => {
  const d = fresh();
  E.renamePerson(d, '#mark-harrison', 'Mark H. Harrison');
  assert.deepEqual(E.describeChanges(seed, d), ['Renamed Mark Harrison to Mark H. Harrison']);
  assert.equal(E.groupsForPerson(d, '#mark-harrison').length, 3);
});

test('a duplicate or empty name is refused', () => {
  const d = fresh();
  assert.throws(() => E.addPerson(d, 'mark harrison'), /already in the people list/);
  assert.throws(() => E.addPerson(d, '   '), /Enter the person/);
  assert.throws(() => E.renamePerson(d, '#eugen-sehorz', 'Mark Harrison'), /already/);
});

test('a person who is still a liaison cannot be removed, and the message says where', () => {
  const d = fresh();
  assert.throws(() => E.removePerson(d, '#natalia-casas'),
    /Global Product Master Data \(GPMD\) SMG, Global Product Classification \(GPC\) SMG/);
});

// ---------- work groups ----------

test('add a work group from pasted gs1.org and Community Room links', () => {
  const d = fresh();
  const page = E.parseGroupLink('https://gs1.org/standards/development-work-groups/#NEW');
  assert.deepEqual(page, { url: 'https://www.gs1.org/standards/development-work-groups#NEW' });
  const room = E.parseGroupLink('https://xchange.gs1.org/cr/gsmp/mswg/gsmpnewmswg/');
  assert.deepEqual(room, { communityRoom: 'https://xchange.gs1.org/cr/gsmp/mswg/gsmpnewmswg', groupType: 'MSWG' });
  const id = E.addGroup(d, { url: page.url, groupType: room.groupType, name: 'GSMP New Topic MSWG', alternateName: 'New Topic MSWG',
    links: [{ name: 'Community Room', url: room.communityRoom }, { name: 'Charter', url: 'https://www.gs1.org/charter.pdf' }] });
  const g = E.findGroup(d, id);
  assert.equal(id, '#new-topic-mswg');
  assert.equal(g.position, 13);
  assert.deepEqual(Object.keys(g), ['@id', '@type', 'groupType', 'name', 'alternateName', 'url', 'subjectOf', 'status', 'position', 'liaisons']);
  // A web page and a PDF get their own schema.org types.
  assert.deepEqual(g.subjectOf.map(l => l['@type']), ['WebPage', 'DigitalDocument']);
  valid(d);
  assert.deepEqual(E.describeChanges(seed, d), ['Added work group New Topic MSWG (MSWG)']);
});

test('parseGroupLink rejects other sites and keeps other gs1.org links', () => {
  assert.equal(E.parseGroupLink('https://example.com/cr/gsmp/smg/x'), null);
  assert.equal(E.parseGroupLink('not a link'), null);
  assert.equal(E.parseGroupLink('http://www.gs1.org/standards/development-work-groups#EDI'), null);
  assert.deepEqual(E.parseGroupLink('https://www.gs1.org/standards/development-work-groups'),
    { url: 'https://www.gs1.org/standards/development-work-groups' });
  assert.deepEqual(E.parseGroupLink(' https://www.gs1.org/standards/development-work-groups#TRACE_EVENT '),
    { url: 'https://www.gs1.org/standards/development-work-groups#TRACE_EVENT' });
});

test('every group links to its panel on the gs1.org work groups page, and keeps its Community Room', () => {
  for (const g of seed.workGroups) {
    assert.match(g.url, /^https:\/\/www\.gs1\.org\/standards\/development-work-groups#[A-Za-z_]+$/, g['@id']);
    assert.equal(g.subjectOf[0].name, 'Community Room', g['@id']);
    assert.match(g.subjectOf[0].url, /^https:\/\/xchange\.gs1\.org\/cr\/gsmp\/(smg|mswg)\//, g['@id']);
    assert.equal(g.subjectOf[0]['@type'], 'WebPage');
  }
  assert.equal(new Set(seed.workGroups.map(g => g.url)).size, seed.workGroups.length, 'each group has its own anchor');
});

test('editing a group keeps the types of its extra links', () => {
  const d = fresh();
  const g = E.findGroup(d, '#edi-smg');
  E.updateGroup(d, '#edi-smg', { groupType: g.groupType, name: g.name, alternateName: g.alternateName, url: g.url,
    links: g.subjectOf.map(l => ({ name: l.name, url: l.url })) });
  assert.deepEqual(E.describeChanges(seed, d), []);
  assert.deepEqual(E.findGroup(d, '#edi-smg').subjectOf, E.findGroup(seed, '#edi-smg').subjectOf);
});

test('a group needs a name, a known type and https links; the short name defaults to the official name', () => {
  const d = fresh();
  const url = 'https://xchange.gs1.org/cr/gsmp/smg/x';
  assert.throws(() => E.addGroup(d, { groupType: 'SMG', name: '', url }), /official name/);
  assert.throws(() => E.addGroup(d, { groupType: 'WG', name: 'X', url }), /type/);
  assert.throws(() => E.addGroup(d, { groupType: 'SMG', name: 'X', url: '' }), /gs1.org work groups page/);
  assert.throws(() => E.addGroup(d, { groupType: 'SMG', name: 'X', url: 'http://example.org' }), /starting with https/);
  assert.throws(() => E.addGroup(d, { groupType: 'SMG', name: 'X', url, links: [{ name: 'Charter', url: '' }] }), /both a name and an address/);
  assert.throws(() => E.addGroup(d, { groupType: 'SMG', name: 'X', url, links: [{ name: 'Charter', url: 'ftp://x' }] }), /“Charter” must be/);
  assert.equal(d.workGroups.length, 12, 'nothing was added by the refused attempts');
  const id = E.addGroup(d, { groupType: 'SMG', name: 'GSMP Something', url: 'https://xchange.gs1.org/cr/gsmp/smg/x' });
  assert.equal(E.findGroup(d, id).alternateName, 'GSMP Something');
});

test('editing a group keeps its key order; a new note goes after position', () => {
  const d = fresh();
  const g = E.findGroup(d, '#edi-smg');
  E.updateGroup(d, '#edi-smg', { groupType: g.groupType, name: g.name, alternateName: 'EDI SMG', url: g.url, links: g.subjectOf, note: 'Meets monthly' });
  const keys = Object.keys(E.findGroup(d, '#edi-smg'));
  assert.deepEqual(keys, ['@id', '@type', 'groupType', 'name', 'alternateName', 'url', 'subjectOf', 'status', 'position', 'note', 'liaisons']);
  assert.deepEqual(E.describeChanges(seed, d), ['GS1 EDI SMG: short name changed to EDI SMG', 'EDI SMG: note added']);
  valid(d);
});

test('removing all extra links drops subjectOf rather than leaving an empty list', () => {
  const d = fresh();
  const g = E.findGroup(d, '#edi-smg');
  E.updateGroup(d, '#edi-smg', { groupType: g.groupType, name: g.name, alternateName: g.alternateName, url: g.url, links: [] });
  assert.equal('subjectOf' in E.findGroup(d, '#edi-smg'), false);
  valid(d);
});

test('disband and restore a group', () => {
  const d = fresh();
  E.setGroupStatus(d, '#eudr-mswg', 'disbanded');
  assert.deepEqual(E.describeChanges(seed, d), ['European Union Deforestation Regulation (EUDR) MSWG: marked as disbanded']);
  E.setGroupStatus(d, '#eudr-mswg', 'active');
  assert.deepEqual(E.describeChanges(seed, d), []);
});

test('moving a group swaps positions with its neighbour of the same type only', () => {
  const d = fresh();
  assert.equal(E.moveGroup(d, '#gpmd-smg', -1), true);
  assert.equal(E.findGroup(d, '#gpmd-smg').position, 1);
  assert.equal(E.findGroup(d, '#id-aidc-smg').position, 2);
  assert.equal(E.moveGroup(d, '#gpmd-smg', -1), false, 'already first SMG');
  assert.equal(E.moveGroup(d, '#digital-freight-interoperability-mswg', -1), false, 'first MSWG does not jump into SMGs');
  assert.deepEqual(E.describeChanges(seed, d), ['Work group order changed']);
  valid(d);
});

// ---------- liaisons ----------

test('add a liaison: the review line matches the plan wording', () => {
  const d = fresh();
  E.addLiaison(d, '#gpc-smg', '#terry-burton');
  assert.deepEqual(E.describeChanges(seed, d), ['Global Product Classification (GPC) SMG: added Terry Burton']);
  valid(d);
});

test('add a liaison with scope and interim, keeping the seed key order', () => {
  const d = fresh();
  E.addLiaison(d, '#edi-smg', '#elsa-braz', { scope: ' Healthcare ', interim: true, startDate: '2027-01-01' });
  const l = E.findGroup(d, '#edi-smg').liaisons.at(-1);
  assert.deepEqual(l, { '@type': 'Role', member: { '@id': '#elsa-braz' }, scope: 'Healthcare', interim: true, startDate: '2027-01-01' });
  assert.deepEqual(E.describeChanges(seed, d), ['GS1 EDI SMG: added Elsa Braz (Healthcare, interim)']);
  valid(d);
});

test('the same person twice with the same scope is refused', () => {
  const d = fresh();
  assert.throws(() => E.addLiaison(d, '#edi-smg', '#tom-eric-schmidt'), /already a liaison/);
  E.addLiaison(d, '#edi-smg', '#tom-eric-schmidt', { scope: 'Other' });
});

test('reassign a liaison (replace one person with another)', () => {
  const d = fresh();
  E.updateLiaison(d, '#visibility-smg', 0, '#ralph-troeger');
  assert.deepEqual(E.describeChanges(seed, d), [
    'Visibility SMG: added Ralph Troeger',
    'Visibility SMG: removed Elizabeth Waldorf',
  ]);
});

test('changing scope or interim is described as such, not as remove and add', () => {
  const d = fresh();
  E.updateLiaison(d, '#circularity-dpp-mswg', 1, '#mark-harrison', { scope: 'RFID sub-team' });
  E.updateLiaison(d, '#ideas-smg', 0, '#steven-keddie', { interim: false });
  assert.deepEqual(E.describeChanges(seed, d), [
    'Images, Digital & Electronic Assets (IDEA) SMG: Steven Keddie no longer interim',
    'Circularity/DPP MSWG: Mark Harrison scope changed from "RFID/NFC sub-team" to "RFID sub-team"',
  ]);
  valid(d);
});

// Wording found in the first real saves (9 December 2026): it read
// "Eugen Sehorz (interim) now interim" and 'scope changed from "none" to "…"'.
test('becoming interim, and adding or removing a scope, read naturally', () => {
  const G = 'Identification/Automatic Identification Data Capture (ID/AIDC) SMG';
  let d = fresh();
  E.updateLiaison(d, '#id-aidc-smg', 0, '#eugen-sehorz', { interim: true });
  assert.deepEqual(E.describeChanges(seed, d), [`${G}: Eugen Sehorz now interim`]);

  d = fresh();
  E.updateLiaison(d, '#id-aidc-smg', 0, '#eugen-sehorz', { scope: 'AIDC sub-team', interim: true });
  assert.deepEqual(E.describeChanges(seed, d), [`${G}: Eugen Sehorz scope set to "AIDC sub-team", now interim`]);

  d = fresh();
  E.updateLiaison(d, '#id-aidc-smg', 1, '#peta-ding', {});
  assert.deepEqual(E.describeChanges(seed, d), [`${G}: Peta Ding scope "GS1 Identification Standard sub-team" removed`]);
  valid(d);
});

test('remove and reorder liaisons', () => {
  const d = fresh();
  E.moveLiaison(d, '#web-technology-smg', 1, -1);
  assert.deepEqual(E.describeChanges(seed, d), ['Web Technology SMG: liaison order changed']);
  E.removeLiaison(d, '#web-technology-smg', 0);
  assert.deepEqual(E.describeChanges(seed, d), ['Web Technology SMG: removed Terry Burton']);
  valid(d);
});

// ---------- commit text and saving ----------

test('commit title and message summarise the change list', () => {
  assert.equal(E.commitTitle([]), 'Liaisons: no changes');
  assert.equal(E.commitTitle(['A']), 'Liaisons: A');
  assert.equal(E.commitTitle(['A', 'B']), 'Liaisons: A and 1 more change');
  assert.equal(E.commitTitle(['A', 'B', 'C']), 'Liaisons: A and 2 more changes');
  assert.equal(E.commitMessage(['A', 'B']), 'Liaisons: A and 1 more change\n\n- A\n- B\n');
});

test('prepareForSave sets dateModified only when something changed', () => {
  assert.equal(E.prepareForSave(seed, fresh(), '2027-01-15').dateModified, seed.dateModified);
  const d = fresh();
  E.addPerson(d, 'Someone New');
  const out = E.prepareForSave(seed, d, '2027-01-15');
  assert.equal(out.dateModified, '2027-01-15');
  assert.equal(d.dateModified, seed.dateModified, 'the working copy is left alone');
});

test('lineDiff shows changed lines with context, in hunks', () => {
  const before = 'a\nb\nc\nd\ne\nf\ng\nh\n';
  const after = 'a\nb\nc\nD\ne\nf\ng\nh\nI\n';
  const hunks = E.lineDiff(before, after, 1);
  assert.deepEqual(hunks, [
    [{ type: ' ', text: 'c' }, { type: '-', text: 'd' }, { type: '+', text: 'D' }, { type: ' ', text: 'e' }],
    [{ type: ' ', text: 'h' }, { type: '+', text: 'I' }],
  ]);
  assert.deepEqual(E.lineDiff('same\n', 'same\n'), []);
});

test('describeProblemPath names the group, person and field in plain words', () => {
  assert.equal(E.describeProblemPath(seed, '/workGroups/6/url'), 'GS1 EDI SMG, gs1.org link');
  assert.equal(E.describeProblemPath(seed, '/workGroups/6/subjectOf/0/url'), 'GS1 EDI SMG, link 1 address');
  assert.equal(E.describeProblemPath(seed, '/workGroups/9/liaisons/1/scope'), 'Circularity/DPP MSWG, liaison Mark Harrison, scope');
  assert.equal(E.describeProblemPath(seed, '/workGroups/9/liaisons/1/member/@id'), 'Circularity/DPP MSWG, liaison Mark Harrison');
  assert.equal(E.describeProblemPath(seed, '/people/0/name'), 'person Eugen Sehorz, name');
  assert.equal(E.describeProblemPath(seed, '/dateModified'), 'last-updated date');
  assert.equal(E.describeProblemPath(seed, '/'), 'the file');
});

test('sortedPeople orders by surname', () => {
  const names = E.sortedPeople(seed).map(p => p.name);
  assert.equal(names[0], 'Elsa Braz');
  assert.equal(names.at(-1), 'Elizabeth Waldorf');
});
