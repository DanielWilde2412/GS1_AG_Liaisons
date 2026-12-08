// Where the liaisons dataset lives on GitHub. Nothing here is secret.
// The GitHub App's Client ID is not set here: the editor asks the token
// endpoint for it, so it lives in one place (the server's config).

// Local development: open edit.html?mock on the dev server (node dev-server.mjs)
// to use the pretend GitHub in dev/mock-github.js instead of the real one.
const mock = ['localhost', '127.0.0.1'].includes(location.hostname)
  && new URLSearchParams(location.search).has('mock');

export default {
  owner: 'DanielWilde2412',
  repo: 'GS1_AG_Liaisons',
  path: 'data/liaisons.jsonld',
  branch: 'main',

  // Pull-request branches are named <branchPrefix>/<github-login>-<timestamp>.
  branchPrefix: 'liaison-edits',

  // The token-exchange script, relative to edit.html (oauth-token.php next to it).
  tokenEndpoint: mock ? 'mock-github/oauth-token' : 'oauth-token.php',

  apiBase: mock ? new URL('mock-github/api', location.href).href.replace(/\/$/, '') : 'https://api.github.com',
  authorizeUrl: mock ? new URL('mock-github/login/oauth/authorize', location.href).href : 'https://github.com/login/oauth/authorize',
  mock,
};
