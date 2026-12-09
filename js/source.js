// Where the viewer reads the data from. No DOM, tested in Node.
//
// On the tool's own site (gladesidemedia.com) the data is read straight from
// the public GitHub repository, as the SST and GenSpec editors do, so a
// co-chair's save shows on the live viewer without anyone uploading files
// (GitHub caches these files for about 5 minutes). The copy on the server is
// the fallback if GitHub can't be reached.
//
// On ref.gs1.org (and on localhost, for development) only the page's own copy
// is read: ref.gs1.org tools must not load anything from elsewhere at runtime.
//
// ?source=github or ?source=local in the page address overrides this, for testing.

export const LOCAL = { data: 'data/liaisons.jsonld', context: 'data/context.jsonld' };

export function rawBase({ owner, repo, branch }) {
  return `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/`;
}

/** True if this page should read the data from GitHub first. */
export function readsFromGitHub(location) {
  const asked = new URLSearchParams(location.search).get('source');
  if (asked === 'github') return true;
  if (asked === 'local') return false;
  const host = location.hostname.toLowerCase();
  if (['localhost', '127.0.0.1', '[::1]', ''].includes(host)) return false;
  return !(host === 'gs1.org' || host.endsWith('.gs1.org'));
}

/**
 * The places to try, in order. Each is { data, context, label }, where label
 * is 'github' or 'server'. The page tries the next one only if a fetch fails.
 */
export function dataSources(location, repo) {
  const local = { ...LOCAL, label: 'server' };
  if (!readsFromGitHub(location)) return [local];
  const base = rawBase({ ...repo, branch: 'main' });
  return [{ data: base + LOCAL.data, context: base + LOCAL.context, label: 'github' }, local];
}
