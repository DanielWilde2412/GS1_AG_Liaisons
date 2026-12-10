// Tests js/github.js against the pretend GitHub in dev/mock-github.js, run
// through the real dev server: sign-in round trip, reading, permission check,
// commit, pull request, and refusing to overwrite someone else's change.

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from '../dev-server.mjs';
import { createGitHub, ConflictError, decodeBase64Utf8, encodeBase64Utf8 } from '../js/github.js';
import * as E from '../js/editing.js';

const seedText = fs.readFileSync(new URL('./fixtures/liaisons.jsonld', import.meta.url), 'utf8');
let server, origin;

before(async () => {
  server = createServer({ seedText });
  await new Promise(r => server.listen(0, r));
  origin = `http://localhost:${server.address().port}`;
});
after(() => server.close());
beforeEach(() => fetch(`${origin}/mock-github/_reset`, { method: 'POST' }));

const mockState = () => fetch(`${origin}/mock-github/_state`).then(r => r.json());

function client() {
  const store = new Map();
  let href = `${origin}/edit.html?mock`;
  const location = { get href() { return href; }, get pathname() { return new URL(href).pathname; } };
  const gh = createGitHub({
    owner: 'DanielWilde2412', repo: 'GS1_AG_Liaisons', path: 'data/liaisons.jsonld', branch: 'main',
    branchPrefix: 'liaison-edits', tokenEndpoint: 'mock-github/oauth-token', mock: true,
    apiBase: `${origin}/mock-github/api`, authorizeUrl: `${origin}/mock-github/login/oauth/authorize`,
  }, {
    location,
    storage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    // Follow the mock's authorise redirect the way a browser would.
    navigate: async url => { const r = await fetch(url, { redirect: 'manual' }); href = r.headers.get('location'); },
    replaceUrl: url => { href = url; },
  });
  return { gh, store, getHref: () => href };
}

async function signedIn() {
  const c = client();
  await c.gh.signIn();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(await c.gh.completeSignInIfReturning(), true);
  return c;
}

test('base64 helpers round-trip accented text', () => {
  const s = 'Tröger — “quotes” €';
  assert.equal(decodeBase64Utf8(encodeBase64Utf8(s)), s);
});

test('reading the file works signed out and returns its sha', async () => {
  const { gh } = client();
  assert.equal(gh.isSignedIn(), false);
  const file = await gh.getFile();
  assert.equal(file.text, seedText);
  assert.match(file.sha, /^[0-9a-f]{40}$/);
});

test('sign-in round trip stores a token and cleans the address bar', async () => {
  const c = await signedIn();
  assert.equal(c.gh.isSignedIn(), true);
  assert.doesNotMatch(c.getHref(), /code=|state=/);
  assert.match(c.getHref(), /edit\.html\?mock$/);
  assert.equal((await c.gh.getUser()).login, 'mock-cochair');
  assert.deepEqual(await c.gh.getRepoAccess(), { canPush: true });
  c.gh.signOut();
  assert.equal(c.gh.isSignedIn(), false);
});

test('a sign-in reply whose state does not match is refused', async () => {
  const c = client();
  await c.gh.signIn();
  await new Promise(r => setTimeout(r, 20));
  assert.match(c.getHref(), /code=mock-code/);
  c.store.set('gs1agliaisons.oauthState', 'a-different-state'); // as if the reply belonged to another sign-in
  await assert.rejects(c.gh.completeSignInIfReturning(), /did not match/);
  assert.equal(c.gh.isSignedIn(), false);
  assert.doesNotMatch(c.getHref(), /code=/, 'the code is still removed from the address bar');
});

test('a co-chair without write access is told so', async () => {
  await fetch(`${origin}/mock-github/_config`, { method: 'POST', body: JSON.stringify({ canPush: false }) });
  const c = await signedIn();
  assert.deepEqual(await c.gh.getRepoAccess(), { canPush: false });
});

function edited(text) {
  const d = JSON.parse(text);
  E.addLiaison(d, '#gpc-smg', '#terry-burton');
  const changes = E.describeChanges(JSON.parse(text), d);
  return { text: E.serialise(E.prepareForSave(JSON.parse(text), d, '2027-01-15'), text), message: E.commitMessage(changes) };
}

test('pull request mode: new branch, commit on it, pull request; main unchanged', async () => {
  const c = await signedIn();
  const base = await c.gh.getFile();
  const { text, message } = edited(base.text);
  const result = await c.gh.save({ base, text, message, mode: 'pr', login: 'Mock-Cochair' });
  assert.equal(result.mode, 'pr');
  assert.match(result.branch, /^liaison-edits\/mock-cochair-\d{8}-\d{6}$/);
  assert.match(result.url, /\/pull\/1$/);
  const s = await mockState();
  assert.equal(s.mainText, seedText, 'main is untouched until the pull request is merged');
  assert.equal(s.pulls[0].title, 'Liaisons: Global Product Classification (GPC) SMG: added Terry Burton');
  assert.equal(s.pulls[0].base, 'main');
  assert.ok(s.branches[result.branch]);
});

test('commit mode writes straight to main', async () => {
  const c = await signedIn();
  const base = await c.gh.getFile();
  const { text, message } = edited(base.text);
  const result = await c.gh.save({ base, text, message, mode: 'commit' });
  assert.equal(result.mode, 'commit');
  const s = await mockState();
  assert.equal(s.mainText, text);
  assert.equal(s.pulls.length, 0);
  const history = await c.gh.getHistory();
  assert.equal(history[0].title, 'Liaisons: Global Product Classification (GPC) SMG: added Terry Burton');
  assert.equal(history[0].author, 'mock-cochair');
});

test("someone else's change in the meantime: nothing is saved, in either mode", async () => {
  const c = await signedIn();
  const base = await c.gh.getFile();
  const theirs = JSON.parse(base.text);
  E.renamePerson(theirs, '#ralph-troeger', 'Ralph Tröger');
  await fetch(`${origin}/mock-github/_external-edit`, { method: 'POST', body: JSON.stringify({ text: E.serialise(theirs, base.text) }) });

  const { text, message } = edited(base.text);
  for (const mode of ['commit', 'pr']) {
    await assert.rejects(c.gh.save({ base, text, message, mode }), e => e instanceof ConflictError && e.conflict === true);
  }
  const s = await mockState();
  assert.match(s.mainText, /Ralph Tröger/, 'their change is kept');
  assert.doesNotMatch(s.mainText, /"#terry-burton"[\s\S]*"#terry-burton"[\s\S]*"#terry-burton"/);
  assert.deepEqual(Object.keys(s.branches), ['main'], 'no stray branches left behind');
});

test('saving signed out is refused by GitHub', async () => {
  const { gh } = client();
  const base = await gh.getFile();
  const { text, message } = edited(base.text);
  await assert.rejects(gh.save({ base, text, message, mode: 'commit' }), e => e.status === 401);
});
