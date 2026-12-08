// A pretend GitHub for local development and tests. It holds one repository
// in memory (branches, commits, pull requests) and answers the few REST calls
// js/github.js makes, plus the sign-in round trip and the token endpoint.
// Nothing is written to disk and nothing is sent to the real GitHub.
//
// Served by dev-server.mjs under /mock-github/; open edit.html?mock to use it.
// Test helpers: POST /mock-github/_reset, GET /mock-github/_state,
// POST /mock-github/_external-edit {text}, POST /mock-github/_config {login, canPush}.

import crypto from 'node:crypto';

const gitBlobSha = text => {
  const body = Buffer.from(text, 'utf8');
  return crypto.createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex');
};
const randomSha = () => crypto.randomBytes(20).toString('hex');

export function createMockGitHub({ seedText, owner, repo, path }) {
  let state;

  function reset() {
    const blob = gitBlobSha(seedText);
    const commit = randomSha();
    state = {
      login: 'mock-cochair',
      canPush: true,
      tokens: new Set(),
      blobs: new Map([[blob, seedText]]),
      commits: new Map([[commit, { files: { [path]: blob }, parent: null, message: 'Initial data', author: 'DanielWilde2412', date: '2026-12-08T12:00:00Z' }]]),
      branches: new Map([['main', commit]]),
      pulls: [],
      log: [],
    };
  }
  reset();

  function commitTo(branch, text, message, author) {
    const parent = state.branches.get(branch);
    const blob = gitBlobSha(text);
    state.blobs.set(blob, text);
    const sha = randomSha();
    state.commits.set(sha, {
      files: { ...state.commits.get(parent).files, [path]: blob },
      parent, message, author, date: new Date().toISOString(),
    });
    state.branches.set(branch, sha);
    return { sha, blob };
  }

  const json = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
    res.end(data === undefined ? '' : JSON.stringify(data));
  };

  async function readJson(req) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const text = Buffer.concat(chunks).toString('utf8');
    return text ? JSON.parse(text) : {};
  }

  const authed = req => state.tokens.has((req.headers.authorization || '').replace(/^Bearer /, ''));
  const resolveRef = ref => (state.branches.has(ref) ? state.branches.get(ref) : state.commits.has(ref) ? ref : null);

  function issueToken() {
    const token = `mock-token-${crypto.randomBytes(6).toString('hex')}`;
    state.tokens.add(token);
    return { access_token: token, token_type: 'bearer', expires_in: 28800, refresh_token: `mock-refresh-${token}`, refresh_token_expires_in: 15897600 };
  }

  // Returns true if it handled the request.
  async function handle(req, res, pathname) {
    const url = new URL(req.url, 'http://localhost');
    const m = req.method;
    const p = pathname;

    // ----- test helpers -----
    if (p === '/_reset' && m === 'POST') { reset(); return json(res, 200, { ok: true }), true; }
    if (p === '/_state' && m === 'GET') {
      const mainText = state.blobs.get(state.commits.get(state.branches.get('main')).files[path]);
      return json(res, 200, {
        login: state.login, canPush: state.canPush,
        branches: Object.fromEntries(state.branches),
        pulls: state.pulls, log: state.log, mainText,
      }), true;
    }
    if (p === '/_external-edit' && m === 'POST') {
      const { text } = await readJson(req);
      commitTo('main', text, 'Edit by someone else', 'another-cochair');
      return json(res, 200, { ok: true }), true;
    }
    if (p === '/_config' && m === 'POST') {
      const body = await readJson(req);
      if ('login' in body) state.login = body.login;
      if ('canPush' in body) state.canPush = !!body.canPush;
      return json(res, 200, { ok: true }), true;
    }

    // ----- sign-in -----
    if (p === '/oauth-token') {
      if (m === 'GET') return json(res, 200, { client_id: 'mock-client-id' }), true;
      const body = await readJson(req);
      if (body.code === 'mock-code' || body.refresh_token?.startsWith('mock-refresh-')) return json(res, 200, issueToken()), true;
      return json(res, 400, { error: 'bad_verification_code', error_description: 'The code passed is incorrect or expired.' }), true;
    }
    if (p === '/login/oauth/authorize' && m === 'GET') {
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('code', 'mock-code');
      back.searchParams.set('state', url.searchParams.get('state') || '');
      res.writeHead(302, { Location: back.href });
      res.end();
      return true;
    }

    // ----- REST API -----
    if (!p.startsWith('/api/')) return false;
    const api = p.slice(4);
    state.log.push(`${m} ${api}`);
    const repoBase = `/repos/${owner}/${repo}`;
    const fileRoute = `${repoBase}/contents/${path}`;

    if (api === '/user' && m === 'GET') {
      if (!authed(req)) return json(res, 401, { message: 'Requires authentication' }), true;
      return json(res, 200, { login: state.login, name: 'Mock Co-chair' }), true;
    }
    if (api === repoBase && m === 'GET') {
      const body = { full_name: `${owner}/${repo}`, private: false, default_branch: 'main' };
      if (authed(req)) body.permissions = { admin: false, maintain: false, push: state.canPush, pull: true };
      return json(res, 200, body), true;
    }
    if (api.startsWith(`${repoBase}/branches/`) && m === 'GET') {
      const name = decodeURIComponent(api.slice(`${repoBase}/branches/`.length));
      const sha = state.branches.get(name);
      if (!sha) return json(res, 404, { message: 'Branch not found' }), true;
      return json(res, 200, { name, commit: { sha } }), true;
    }
    if (api === fileRoute && m === 'GET') {
      const commit = resolveRef(url.searchParams.get('ref') || 'main');
      if (!commit) return json(res, 404, { message: 'No commit found for the ref' }), true;
      const blob = state.commits.get(commit).files[path];
      const text = state.blobs.get(blob);
      return json(res, 200, { name: path.split('/').pop(), path, sha: blob, size: Buffer.byteLength(text), encoding: 'base64', content: Buffer.from(text, 'utf8').toString('base64') }), true;
    }
    if (api === fileRoute && m === 'PUT') {
      if (!authed(req)) return json(res, 401, { message: 'Requires authentication' }), true;
      if (!state.canPush) return json(res, 403, { message: 'Resource not accessible by integration' }), true;
      const body = await readJson(req);
      const branch = body.branch || 'main';
      if (!state.branches.has(branch)) return json(res, 404, { message: 'Branch not found' }), true;
      const current = state.commits.get(state.branches.get(branch)).files[path];
      if (body.sha !== current) return json(res, 409, { message: `${path} does not match ${body.sha}` }), true;
      const text = Buffer.from(body.content, 'base64').toString('utf8');
      const { sha, blob } = commitTo(branch, text, body.message, state.login);
      return json(res, 200, {
        content: { path, sha: blob },
        commit: { sha, message: body.message, html_url: `https://github.com/${owner}/${repo}/commit/${sha}` },
      }), true;
    }
    if (api === `${repoBase}/git/refs` && m === 'POST') {
      if (!authed(req) || !state.canPush) return json(res, authed(req) ? 403 : 401, { message: 'Not allowed' }), true;
      const body = await readJson(req);
      const name = String(body.ref).replace(/^refs\/heads\//, '');
      if (state.branches.has(name)) return json(res, 422, { message: 'Reference already exists' }), true;
      if (!state.commits.has(body.sha)) return json(res, 422, { message: 'Object does not exist' }), true;
      state.branches.set(name, body.sha);
      return json(res, 201, { ref: body.ref, object: { sha: body.sha } }), true;
    }
    if (api.startsWith(`${repoBase}/git/refs/heads/`) && m === 'DELETE') {
      if (!authed(req)) return json(res, 401, { message: 'Requires authentication' }), true;
      state.branches.delete(decodeURIComponent(api.slice(`${repoBase}/git/refs/heads/`.length)));
      res.writeHead(204); res.end();
      return true;
    }
    if (api === `${repoBase}/pulls` && m === 'POST') {
      if (!authed(req) || !state.canPush) return json(res, authed(req) ? 403 : 401, { message: 'Not allowed' }), true;
      const body = await readJson(req);
      const number = state.pulls.length + 1;
      state.pulls.push({ number, head: body.head, base: body.base, title: body.title, body: body.body });
      return json(res, 201, { number, html_url: `https://github.com/${owner}/${repo}/pull/${number}` }), true;
    }
    if (api === `${repoBase}/commits` && m === 'GET') {
      const list = [];
      let sha = resolveRef(url.searchParams.get('sha') || 'main');
      const limit = Number(url.searchParams.get('per_page') || 30);
      while (sha && list.length < limit) {
        const c = state.commits.get(sha);
        list.push({
          sha, html_url: `https://github.com/${owner}/${repo}/commit/${sha}`,
          author: { login: c.author },
          commit: { message: c.message, author: { name: c.author, date: c.date } },
        });
        sha = c.parent;
      }
      return json(res, 200, list), true;
    }
    return json(res, 404, { message: `Mock GitHub has no route for ${m} ${api}` }), true;
  }

  return { handle, reset };
}
