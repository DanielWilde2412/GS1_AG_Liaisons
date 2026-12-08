// Keeps sw.js's offline file list in step with what the page actually loads,
// so a new stylesheet or script can't be forgotten and break offline use.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const read = p => fs.readFileSync(new URL(p, root), 'utf8');

const sw = read('sw.js');
const listOf = name => {
  const m = new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`).exec(sw);
  assert.ok(m, `${name} list not found in sw.js`);
  return [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
};
const SHELL = listOf('SHELL');
const DATA_FILES = listOf('DATA_FILES');

// Local files referenced by index.html (href/src), excluding the data files,
// which the worker handles network-first.
function pageFiles() {
  const html = read('index.html');
  // (?<![:\w-]) skips Vue bindings such as :href="g.url".
  return [...html.matchAll(/(?<![:\w-])(?:href|src)="([^"#?]+)"/g)]
    .map(m => m[1])
    .filter(u => !/^(https?:|mailto:|data:)/.test(u) && u !== './')
    .filter(u => !DATA_FILES.includes(u));
}

function cssImports(file) {
  return [...read(file).matchAll(/@import\s+url\(["']?\.\/([^"')]+)["']?\)/g)].map(m => `css/${m[1]}`);
}

function jsImports(file) {
  return [...read(file).matchAll(/from\s+'\.\/([^']+)'/g)].map(m => `js/${m[1]}`);
}

test('every file in the offline list exists', () => {
  for (const f of SHELL.filter(f => f !== './')) {
    assert.ok(fs.existsSync(new URL(f, root)), `sw.js lists ${f}, which does not exist`);
  }
  for (const f of DATA_FILES) assert.ok(fs.existsSync(new URL(f, root)), `${f} missing`);
});

test('the offline list includes everything the page loads', () => {
  const needed = new Set(pageFiles());
  for (const f of [...needed]) {
    if (f.endsWith('.css')) cssImports(f).forEach(x => needed.add(x));
    if (f.endsWith('.js') && f.startsWith('js/')) jsImports(f).forEach(x => needed.add(x));
  }
  const manifest = JSON.parse(read('manifest.webmanifest'));
  manifest.icons.forEach(i => needed.add(i.src));
  const missing = [...needed].filter(f => !SHELL.includes(f));
  assert.deepEqual(missing, [], `add these to SHELL in sw.js and bump VERSION: ${missing.join(', ')}`);
});

test('the page registers the worker and links the manifest', () => {
  assert.match(read('js/viewer.js'), /serviceWorker\.register\('sw\.js'\)/);
  assert.match(read('index.html'), /<link rel="manifest" href="manifest\.webmanifest">/);
});

test('the manifest has what Chrome and Edge need to install the app', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.ok(m.name && m.short_name && m.start_url);
  assert.ok(['standalone', 'fullscreen', 'minimal-ui'].includes(m.display));
  const sizes = m.icons.map(i => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
});
