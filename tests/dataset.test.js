// Node tests for js/dataset.js (the viewer's data logic).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  fold, formatDate, surnameKey, indexDataset, matchesGroup, filterGroups,
  sectionsFor, byPerson, withInlineContext,
} from '../js/dataset.js';

const read = p => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), 'utf8'));
const seed = read('./fixtures/liaisons.jsonld');
const context = read('../data/context.jsonld');
const { groups } = indexDataset(seed);
const labels = list => list.map(g => g.label);

test('fold lower-cases and strips accents', () => {
  assert.equal(fold('  Tröger  '), 'troger');
  assert.equal(fold(undefined), '');
});

test('formatDate writes dates in words', () => {
  assert.equal(formatDate('2026-12-08'), '8 December 2026');
  assert.equal(formatDate('not a date'), 'not a date');
});

test('surnameKey sorts by the last name', () => {
  assert.equal(surnameKey('Tom Eric Schmidt'), 'schmidt tom eric');
  assert.equal(surnameKey('Cher'), 'cher');
});

test('indexDataset resolves people and keeps position order', () => {
  assert.equal(groups.length, 12);
  assert.deepEqual(groups.map(g => g.id).slice(0, 2), ['#id-aidc-smg', '#gpmd-smg']);
  const ideas = groups.find(g => g.id === '#ideas-smg');
  assert.deepEqual(ideas.liaisons.map(l => [l.person.name, l.interim]), [['Steven Keddie', true], ['Elsa Braz', true]]);
});

test('indexDataset sorts by position even if the file order differs', () => {
  const shuffled = structuredClone(seed);
  shuffled.workGroups.reverse();
  assert.deepEqual(indexDataset(shuffled).groups.map(g => g.id), groups.map(g => g.id));
});

test('sections split SMGs and MSWGs in that order', () => {
  const s = sectionsFor(groups);
  assert.deepEqual(s.map(x => [x.type, x.groups.length]), [['SMG', 8], ['MSWG', 4]]);
});

test('search matches group labels, official names, people, scopes and "interim"', () => {
  assert.deepEqual(labels(filterGroups(groups, 'edi')), ['GS1 EDI SMG']);
  assert.deepEqual(labels(filterGroups(groups, 'deforestation')), ['European Union Deforestation Regulation (EUDR) MSWG']);
  assert.equal(filterGroups(groups, 'mark harrison').length, 3);
  assert.deepEqual(labels(filterGroups(groups, 'rfid')), ['Circularity/DPP MSWG']);
  assert.deepEqual(labels(filterGroups(groups, 'interim')), ['Images, Digital & Electronic Assets (IDEA) SMG']);
  assert.equal(filterGroups(groups, 'nothing-like-this').length, 0);
  assert.equal(filterGroups(groups, '').length, 12);
});

test('every search word must match', () => {
  assert.deepEqual(labels(filterGroups(groups, 'natalia gpc')), ['Global Product Classification (GPC) SMG']);
});

test('disbanded groups are kept out of the active list', () => {
  const data = structuredClone(seed);
  data.workGroups[6].status = 'disbanded';
  const g = indexDataset(data).groups;
  assert.equal(filterGroups(g, '').length, 11);
  assert.deepEqual(labels(filterGroups(g, '', 'disbanded')), ['GS1 EDI SMG']);
  assert.equal(byPerson(g).some(p => p.person.name === 'Tom Eric Schmidt'), false);
});

test('byPerson lists each liaison once, by surname, with their groups', () => {
  const people = byPerson(groups);
  assert.equal(people.length, 13);
  assert.equal(people[0].person.name, 'Elsa Braz');
  assert.equal(people.at(-1).person.name, 'Elizabeth Waldorf');
  const mark = people.find(p => p.person.name === 'Mark Harrison');
  assert.equal(mark.roles.length, 3);
  assert.equal(mark.roles.find(r => r.scope).scope, 'RFID/NFC sub-team');
});

test('byPerson search: a name match keeps all groups, otherwise only matching groups', () => {
  const byName = byPerson(groups, 'harrison');
  assert.equal(byName.length, 1);
  assert.equal(byName[0].roles.length, 3);

  const byGroup = byPerson(groups, 'web technology');
  assert.deepEqual(byGroup.map(p => p.person.name), ['Terry Burton', 'Mark Harrison']);
  assert.ok(byGroup.every(p => p.roles.length === 1));
});

test('matchesGroup with an empty query matches everything', () => {
  assert.equal(matchesGroup(groups[0], '   '), true);
});

test('withInlineContext embeds the context and leaves the original alone', () => {
  const doc = withInlineContext(seed, context);
  assert.equal(typeof doc['@context'], 'object');
  assert.equal(doc['@context']['@vocab'], 'https://schema.org/');
  assert.equal(seed['@context'], 'context.jsonld');
});
