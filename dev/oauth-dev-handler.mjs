// Local stand-in for oauth-token.php, used by dev-server.mjs so real GitHub
// sign-in can be tried on http://localhost:8080/edit.html.
//
// It reads GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET from .env.local in the
// repository folder (git-ignored; never commit it). It behaves like
// oauth-token.php:
//   GET                                  -> { client_id }
//   POST { "code": "..." }               -> user access token (+ refresh token)
//   POST { "refresh_token": "..." }      -> renewed tokens
// The secret is only ever sent to github.com, never to the browser.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TOKEN_FIELDS = ['access_token', 'expires_in', 'refresh_token', 'refresh_token_expires_in', 'token_type', 'scope'];

export function loadEnv(dir = ROOT) {
  const file = join(dir, '.env.local');
  const env = {};
  if (!existsSync(file)) return env;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (line.trim().startsWith('#')) continue;
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 64 * 1024) throw new Error('body too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Make a request handler. Options are for tests:
 *   getEnv: () => ({ GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET })   (default: read .env.local on each request)
 *   fetch:  the fetch used to call github.com                     (default: global fetch)
 */
export function createTokenHandler({ getEnv = loadEnv, fetch: fetchFn = globalThis.fetch } = {}) {
  return async function handleTokenRequest(req, res) {
    const env = getEnv();
    const clientId = env.GITHUB_CLIENT_ID;
    const clientSecret = env.GITHUB_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
      return sendJson(res, 500, { error: 'server_not_configured', error_description: 'Fill in GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in .env.local' });
    }
    if (req.method === 'GET') return sendJson(res, 200, { client_id: clientId });
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });

    let input;
    try { input = JSON.parse(await readBody(req)); } catch { return sendJson(res, 400, { error: 'bad_request', error_description: 'Expected a JSON body' }); }
    if (!input || typeof input !== 'object') return sendJson(res, 400, { error: 'bad_request', error_description: 'Expected a JSON body' });

    const params = new URLSearchParams({ client_id: clientId, client_secret: clientSecret });
    if (typeof input.code === 'string' && input.code) params.set('code', input.code);
    else if (typeof input.refresh_token === 'string' && input.refresh_token) {
      params.set('grant_type', 'refresh_token');
      params.set('refresh_token', input.refresh_token);
    } else return sendJson(res, 400, { error: 'bad_request', error_description: 'Send "code" or "refresh_token"' });

    let data;
    try {
      const r = await fetchFn('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'gs1-ag-liaisons-dev' },
        body: params,
      });
      data = await r.json();
    } catch (e) {
      return sendJson(res, 502, { error: 'upstream_unreachable', error_description: String(e.message || e) });
    }
    if (data.error) return sendJson(res, 400, { error: data.error, error_description: data.error_description || data.error });
    const out = {};
    for (const k of TOKEN_FIELDS) if (k in data) out[k] = data[k];
    return sendJson(res, 200, out);
  };
}
