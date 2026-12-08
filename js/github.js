// GitHub sign-in (GitHub App user tokens) and the few REST calls the editor
// needs. Follows the GS1 Glossary editor's js/github.js. The App's client
// secret never reaches the browser: the one-time code and refresh token are
// swapped for access tokens by the token endpoint (oauth-token.php).
//
// `env` lets Node tests supply fetch, storage and the page address; in the
// browser the defaults are the real ones.

const STORE_KEY = 'gs1agliaisons.githubToken';
const STATE_KEY = 'gs1agliaisons.oauthState';
const RENEW_MARGIN_MS = 5 * 60 * 1000;

export class GitHubError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export class ConflictError extends GitHubError {
  constructor(message) {
    super(message, 409);
    this.conflict = true;
  }
}

export function createGitHub(config, env = {}) {
  const fetchFn = env.fetch || ((...a) => fetch(...a));
  const storage = env.storage || sessionStorage;
  const loc = env.location || window.location;
  const navigate = env.navigate || (url => window.location.assign(url));
  const replaceUrl = env.replaceUrl || (url => window.history.replaceState(null, '', url));
  const now = env.now || (() => Date.now());

  const API = config.apiBase || 'https://api.github.com';
  const endpoint = new URL(config.tokenEndpoint, loc.href).href;
  const redirectUri = new URL(loc.pathname, loc.href).href + (config.mock ? '?mock' : '');
  let clientIdPromise = null;
  let refreshing = null;

  // --- token storage (sessionStorage: cleared when the tab closes) ---
  function loadToken() {
    try { return JSON.parse(storage.getItem(STORE_KEY)); } catch { return null; }
  }
  function saveToken(t) {
    const at = now();
    const token = {
      access_token: t.access_token,
      refresh_token: t.refresh_token || null,
      expires_at: t.expires_in ? at + Number(t.expires_in) * 1000 : null,
      refresh_expires_at: t.refresh_token_expires_in ? at + Number(t.refresh_token_expires_in) * 1000 : null,
    };
    storage.setItem(STORE_KEY, JSON.stringify(token));
    return token;
  }
  function clearToken() {
    storage.removeItem(STORE_KEY);
  }

  async function postToEndpoint(body) {
    let res;
    try {
      res = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new GitHubError(`Sign-in failed: could not reach ${config.tokenEndpoint}`, 0);
    }
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch {
      throw new GitHubError('Sign-in failed: the token service did not answer properly (check the server’s PHP error log).', res.status, text);
    }
    if (!res.ok || data.error) {
      throw new GitHubError(`Sign-in failed: ${data.error_description || data.error || res.statusText}`, res.status, data);
    }
    return data;
  }

  async function getClientId() {
    if (!clientIdPromise) {
      clientIdPromise = fetchFn(endpoint, { headers: { Accept: 'application/json' } })
        .then(r => r.json())
        .then(d => {
          if (!d.client_id) {
            throw new GitHubError(`Sign-in is not set up on this server yet (${d.error || 'not configured'}).`, 500, d);
          }
          return d.client_id;
        })
        .catch(e => { clientIdPromise = null; throw e instanceof GitHubError ? e : new GitHubError('Sign-in is not available: the token service could not be reached.', 0); });
    }
    return clientIdPromise;
  }

  // --- sign-in flow ---
  async function signIn() {
    const clientId = await getClientId();
    const state = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    storage.setItem(STATE_KEY, state);
    const url = new URL(config.authorizeUrl || 'https://github.com/login/oauth/authorize');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', state);
    navigate(url.href);
  }

  /** Call on page load. Finishes a sign-in if GitHub just redirected back here. */
  async function completeSignInIfReturning() {
    const params = new URL(loc.href).searchParams;
    const code = params.get('code');
    const state = params.get('state');
    const oauthError = params.get('error');
    if (!code && !oauthError) return false;

    const clean = new URL(loc.href);
    ['code', 'state', 'error', 'error_description', 'error_uri'].forEach(p => clean.searchParams.delete(p));
    // Keep flag-style parameters as they were (?mock, not ?mock=).
    replaceUrl(clean.href.replace(/([?&][^=&#]+)=(?=[&#]|$)/g, '$1'));

    if (oauthError) throw new GitHubError(`Sign-in cancelled: ${params.get('error_description') || oauthError}`, 0);
    const expected = storage.getItem(STATE_KEY);
    storage.removeItem(STATE_KEY);
    if (!expected || expected !== state) throw new GitHubError('Sign-in failed: the reply did not match this sign-in. Please try again.', 0);

    saveToken(await postToEndpoint({ code }));
    return true;
  }

  function signOut() {
    clearToken();
  }

  function isSignedIn() {
    const t = loadToken();
    if (!t || !t.access_token) return false;
    const refreshable = t.refresh_token && (!t.refresh_expires_at || t.refresh_expires_at > now());
    return !(t.expires_at && t.expires_at < now() && !refreshable);
  }

  async function renew() {
    const t = loadToken();
    if (!t || !t.refresh_token) {
      clearToken();
      throw new GitHubError('Your GitHub session has ended. Please sign in again.', 401);
    }
    if (!refreshing) {
      refreshing = postToEndpoint({ refresh_token: t.refresh_token })
        .then(saveToken)
        .catch(e => { clearToken(); throw new GitHubError('Your GitHub session has ended. Please sign in again.', 401, e.body); })
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }

  async function accessToken() {
    let t = loadToken();
    if (!t) return null;
    if (t.expires_at && t.expires_at - RENEW_MARGIN_MS < now()) t = await renew();
    return t.access_token;
  }

  // --- REST ---
  async function api(path, { method = 'GET', body, retry = true, auth = true } = {}) {
    const token = auth ? await accessToken() : null;
    const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetchFn(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store' });
    } catch {
      throw new GitHubError('Could not reach GitHub. Check your connection and try again.', 0);
    }
    if (res.status === 401 && token && retry) {
      await renew();
      return api(path, { method, body, retry: false });
    }
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) throw new GitHubError((data && data.message) || res.statusText, res.status, data);
    return data;
  }

  const repoPath = `/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}`;
  const filePath = config.path.split('/').map(encodeURIComponent).join('/');
  const refPath = name => name.split('/').map(encodeURIComponent).join('/');

  function getUser() {
    return api('/user');
  }

  /** { canPush } for the signed-in user on the dataset repo. */
  async function getRepoAccess() {
    try {
      const repo = await api(repoPath);
      const p = repo.permissions || {};
      return { canPush: !!(p.push || p.maintain || p.admin) };
    } catch (e) {
      if (e.status === 404 || e.status === 403) return { canPush: false };
      throw e;
    }
  }

  /**
   * The dataset file on the branch as { text, sha, commitSha }. Works signed
   * out too (the repository is public), within GitHub's limit of 60 requests
   * an hour per address.
   */
  async function getFile(ref = config.branch) {
    const branch = await api(`${repoPath}/branches/${refPath(ref)}`);
    const commitSha = branch.commit.sha;
    const meta = await api(`${repoPath}/contents/${filePath}?ref=${commitSha}`);
    let b64 = meta.content;
    if (!b64 || meta.encoding === 'none') b64 = (await api(`${repoPath}/git/blobs/${meta.sha}`)).content;
    return { text: decodeBase64Utf8(b64), sha: meta.sha, commitSha };
  }

  /** Recent commits that changed the dataset, newest first. */
  async function getHistory(count = 10) {
    const list = await api(`${repoPath}/commits?path=${encodeURIComponent(config.path)}&sha=${encodeURIComponent(config.branch)}&per_page=${count}`);
    return list.map(c => ({
      sha: c.sha,
      url: c.html_url,
      title: c.commit.message.split('\n')[0],
      author: c.author?.login || c.commit.author?.name || 'unknown',
      date: c.commit.author?.date || c.commit.committer?.date || '',
    }));
  }

  function putFile({ branch, text, sha, message }) {
    return api(`${repoPath}/contents/${filePath}`, {
      method: 'PUT',
      body: { message, content: encodeBase64Utf8(text), sha, branch },
    });
  }

  async function deleteBranch(name) {
    try { await api(`${repoPath}/git/refs/heads/${refPath(name)}`, { method: 'DELETE' }); } catch { /* best effort */ }
  }

  /**
   * Save new file contents. `base` is the { text, sha, commitSha } the edits
   * started from. Before writing, the file on GitHub is read again; if it has
   * changed since `base`, nothing is written and a ConflictError is thrown.
   * The PUT also carries `base.sha`, so GitHub itself refuses a stale write.
   *
   * mode 'pr' (default): new branch <branchPrefix>/<login>-<time>, commit, pull request.
   * mode 'commit': commit straight to the main branch.
   */
  async function save({ base, text, message, mode = 'pr', login = 'editor', prBody = '' }) {
    const latest = await getFile(config.branch);
    if (latest.sha !== base.sha) {
      throw new ConflictError('Someone else has changed the liaison list on GitHub since you opened it, so nothing was saved.');
    }
    const title = message.split('\n')[0];

    if (mode === 'commit') {
      try {
        const res = await putFile({ branch: config.branch, text, sha: base.sha, message });
        return { mode, url: res.commit.html_url, commitSha: res.commit.sha, sha: res.content.sha };
      } catch (e) {
        if (e.status === 409) throw new ConflictError('The liaison list changed on GitHub while saving, so nothing was saved.');
        throw e;
      }
    }

    const stamp = new Date(now()).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '-');
    const branch = `${config.branchPrefix}/${String(login).toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-${stamp}`;
    await api(`${repoPath}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${branch}`, sha: latest.commitSha } });
    try {
      await putFile({ branch, text, sha: base.sha, message });
      const pr = await api(`${repoPath}/pulls`, {
        method: 'POST',
        body: { head: branch, base: config.branch, title, body: prBody || message.split('\n').slice(2).join('\n') },
      });
      return { mode, url: pr.html_url, number: pr.number, branch };
    } catch (e) {
      await deleteBranch(branch);
      if (e.status === 409) throw new ConflictError('The liaison list changed on GitHub while saving, so nothing was saved.');
      throw e;
    }
  }

  return {
    signIn, signOut, completeSignInIfReturning, isSignedIn,
    getUser, getRepoAccess, getFile, getHistory, save,
  };
}

// --- UTF-8 safe base64 (never bare btoa: it throws on accents and symbols) ---
export function decodeBase64Utf8(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

export function encodeBase64Utf8(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}
