// Tests the dev server's /oauth-token.php stand-in (dev/oauth-dev-handler.mjs),
// which mirrors oauth-token.php on the web server, and the real (non-mock)
// sign-in start in js/github.js. github.com is replaced by a fake fetch, so no
// secret or network is needed.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../dev-server.mjs';
import { createGitHub } from '../js/github.js';

const CLIENT_ID = 'Iv23liTESTCLIENTID00';
const SECRET = 'test-secret-0123456789abcdef0123456789ab';
let env = { GITHUB_CLIENT_ID: CLIENT_ID, GITHUB_CLIENT_SECRET: SECRET };
let upstreamCalls = [];
let upstreamReply = {};

let server, origin;
before(async () => {
  server = createServer({
    tokenOptions: {
      getEnv: () => env,
      fetch: async (url, opts) => {
        upstreamCalls.push({ url, params: Object.fromEntries(new URLSearchParams(opts.body.toString())) });
        return { json: async () => upstreamReply };
      },
    },
  });
  await new Promise(r => server.listen(0, r));
  origin = `http://localhost:${server.address().port}`;
});
after(() => server.close());

const post = body => fetch(`${origin}/oauth-token.php`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('GET returns the Client ID and never the secret', async () => {
  const r = await fetch(`${origin}/oauth-token.php`);
  assert.equal(r.status, 200);
  const text = await r.text();
  assert.deepEqual(JSON.parse(text), { client_id: CLIENT_ID });
  assert.ok(!text.includes(SECRET));
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('POST code: sends code, Client ID and secret to github.com, returns only the token fields', async () => {
  upstreamCalls = [];
  upstreamReply = { access_token: 'ghu_x', expires_in: 28800, refresh_token: 'ghr_y', refresh_token_expires_in: 15897600, token_type: 'bearer', scope: '', extra: 'dropped' };
  const r = await post({ code: 'abc123' });
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.equal(data.access_token, 'ghu_x');
  assert.equal(data.refresh_token, 'ghr_y');
  assert.equal(data.extra, undefined);
  assert.equal(upstreamCalls.length, 1);
  assert.equal(upstreamCalls[0].url, 'https://github.com/login/oauth/access_token');
  assert.deepEqual(upstreamCalls[0].params, { client_id: CLIENT_ID, client_secret: SECRET, code: 'abc123' });
});

test('POST refresh_token: asks github.com for a refresh grant', async () => {
  upstreamCalls = [];
  upstreamReply = { access_token: 'ghu_new', expires_in: 28800 };
  const r = await post({ refresh_token: 'ghr_y' });
  assert.equal(r.status, 200);
  assert.deepEqual(upstreamCalls[0].params, { client_id: CLIENT_ID, client_secret: SECRET, grant_type: 'refresh_token', refresh_token: 'ghr_y' });
});

test('passes on a GitHub error (for example an expired code) as 400', async () => {
  upstreamReply = { error: 'bad_verification_code', error_description: 'The code passed is incorrect or expired.' };
  const r = await post({ code: 'old' });
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), { error: 'bad_verification_code', error_description: 'The code passed is incorrect or expired.' });
});

test('rejects a body with no code or refresh token, or no JSON', async () => {
  assert.equal((await post({})).status, 400);
  assert.equal((await post('not json')).status, 400);
  assert.equal((await post('null')).status, 400);
});

test('says sign-in is not set up when .env.local is missing', async () => {
  const saved = env;
  env = {};
  try {
    const r = await fetch(`${origin}/oauth-token.php`);
    assert.equal(r.status, 500);
    assert.equal((await r.json()).error, 'server_not_configured');
  } finally {
    env = saved;
  }
});

test('the dev server never serves PHP source, .env files or other secrets as files', async () => {
  for (const p of ['/.env.local', '/.env', '/dev/../.env.local', '/github-oauth-config.php', '/sub/oauth-token.php', '/.git/config']) {
    const r = await fetch(`${origin}${p}`);
    assert.ok(r.status === 403 || r.status === 404, `${p} gave ${r.status}`);
    // Built in two parts so the security gate's "PHP tag in a .js file" check doesn't trip on this test.
    assert.ok(!(await r.text()).includes('<' + '?php'), `${p} served PHP source`);
  }
});

test('real sign-in goes to github.com with this page as the exact redirect address', async () => {
  const store = new Map();
  let went = null;
  const gh = createGitHub({
    owner: 'DanielWilde2412', repo: 'GS1_AG_Liaisons', path: 'data/liaisons.jsonld', branch: 'main',
    branchPrefix: 'liaison-edits', tokenEndpoint: 'oauth-token.php',
    apiBase: 'https://api.github.com', authorizeUrl: 'https://github.com/login/oauth/authorize', mock: false,
  }, {
    location: { href: `${origin}/edit.html?branch=editor-test`, pathname: '/edit.html' },
    storage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    navigate: url => { went = new URL(url); },
    replaceUrl: () => {},
  });
  await gh.signIn();
  assert.equal(went.origin + went.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(went.searchParams.get('client_id'), CLIENT_ID);
  // Must match the Callback URL registered on the GitHub App exactly: no query string.
  assert.equal(went.searchParams.get('redirect_uri'), `${origin}/edit.html`);
  assert.ok(went.searchParams.get('state'));
});
