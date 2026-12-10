// Local development server: serves this folder as static files.
// Needed because the pages use ES modules, which browsers won't load from file://.
//
// It also runs a pretend GitHub (dev/mock-github.js) under /mock-github/, so
// the editor can be tried end to end without touching the real repository:
// open http://localhost:8080/edit.html?mock
//
// For real GitHub sign-in it answers /oauth-token.php the way the PHP script
// does on the web server, using the GitHub App's Client ID and secret from
// .env.local (see dev/oauth-dev-handler.mjs). Sign-in only works on
// http://localhost:8080/edit.html, the address registered on the GitHub App.
//
// Usage: node dev-server.mjs [port]   (default 8080)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMockGitHub } from './dev/mock-github.js';
import { createTokenHandler, loadEnv } from './dev/oauth-dev-handler.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.argv[2] || process.env.PORT || 8080);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jsonld': 'application/ld+json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// Never serve secrets or server code as files, even locally.
const BLOCKED = /[\\/](\.(git|claude)|\.env[^\\/]*|[^\\/]*\.php)([\\/]|$)/i;

/**
 * tokenOptions go to createTokenHandler (tests pass a fake env and fetch).
 * seedText is the pretend GitHub's starting data file (tests pass a fixed copy);
 * by default it is this folder's data/liaisons.jsonld.
 */
export function createServer({ tokenOptions, seedText } = {}) {
  const handleToken = createTokenHandler(tokenOptions);
  const mock = createMockGitHub({
    seedText: seedText ?? fs.readFileSync(path.join(root, 'data', 'liaisons.jsonld'), 'utf8'),
    owner: 'DanielWilde2412',
    repo: 'GS1_AG_Liaisons',
    path: 'data/liaisons.jsonld',
  });

  return http.createServer(async (req, res) => {
    try {
      const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (urlPath.startsWith('/mock-github/')) {
        if (await mock.handle(req, res, urlPath.slice('/mock-github'.length))) return;
      }
      if (urlPath === '/oauth-token.php') {
        await handleToken(req, res);
        return;
      }

      let file = path.normalize(path.join(root, urlPath));
      if (!file.startsWith(root) || BLOCKED.test(file.slice(root.length))) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
      fs.readFile(file, (err, body) => {
        if (err) {
          res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        res.end(body);
      });
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'text/plain' }).end(`Dev server error: ${e.message}`);
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createServer().listen(port, () => {
    console.log(`Viewer:  http://localhost:${port}/`);
    console.log(`Editor:  http://localhost:${port}/edit.html?mock  (pretend GitHub, nothing is saved for real)`);
    const env = loadEnv();
    if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
      console.log(`Editor:  http://localhost:${port}/edit.html  (real GitHub sign-in)`);
    } else {
      console.log('Real GitHub sign-in is off: .env.local is missing or incomplete (see README).');
    }
  });
}
