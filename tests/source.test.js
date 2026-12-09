// Tests js/source.js: where the viewer reads the data from on each host.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dataSources, readsFromGitHub, rawBase } from '../js/source.js';

const repo = { owner: 'DanielWilde2412', repo: 'GS1_AG_Liaisons', branch: 'editor-test' };
const at = href => { const u = new URL(href); return { hostname: u.hostname, search: u.search }; };
const RAW = 'https://raw.githubusercontent.com/DanielWilde2412/GS1_AG_Liaisons/main/';

test('on gladesidemedia.com: GitHub first, then the server copy', () => {
  assert.deepEqual(dataSources(at('https://gladesidemedia.com/GS1_AG_Liaisons/'), repo), [
    { data: RAW + 'data/liaisons.jsonld', context: RAW + 'data/context.jsonld', label: 'github' },
    { data: 'data/liaisons.jsonld', context: 'data/context.jsonld', label: 'server' },
  ]);
});

test('always reads main, even if the editor is pointed at a test branch', () => {
  assert.ok(dataSources(at('https://gladesidemedia.com/x/'), repo)[0].data.startsWith(RAW));
});

test('on ref.gs1.org (and any gs1.org host): only the page’s own copy', () => {
  for (const href of ['https://ref.gs1.org/architecture/gsmp-liaisons/', 'https://gs1.org/x', 'https://www.GS1.org/x']) {
    assert.deepEqual(dataSources(at(href), repo), [{ data: 'data/liaisons.jsonld', context: 'data/context.jsonld', label: 'server' }], href);
  }
});

test('not fooled by a host that merely contains gs1.org', () => {
  assert.equal(readsFromGitHub(at('https://notgs1.org/')), true);
  assert.equal(readsFromGitHub(at('https://ref.gs1.org.example.com/')), true);
});

test('on localhost: the local copy, unless ?source=github', () => {
  assert.equal(readsFromGitHub(at('http://localhost:8080/')), false);
  assert.equal(readsFromGitHub(at('http://127.0.0.1:8080/')), false);
  assert.equal(readsFromGitHub(at('http://localhost:8080/?source=github')), true);
  assert.equal(readsFromGitHub(at('https://gladesidemedia.com/x/?source=local')), false);
});

test('raw address escapes the branch name', () => {
  assert.equal(rawBase(repo), 'https://raw.githubusercontent.com/DanielWilde2412/GS1_AG_Liaisons/editor-test/');
  assert.equal(rawBase({ ...repo, branch: 'a b' }), 'https://raw.githubusercontent.com/DanielWilde2412/GS1_AG_Liaisons/a%20b/');
});
