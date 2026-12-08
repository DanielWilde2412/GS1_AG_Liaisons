// Remakes the PNG app icons from assets/icon.svg, which is the master copy.
// Never edit the PNGs directly: change icon.svg and run this.
//
// Usage: node scripts/make-icons.js
// Needs Microsoft Edge or Google Chrome installed (it renders the SVG headless).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svg = path.join(root, 'assets', 'icon.svg');
const SIZES = [192, 512];

const candidates = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const browser = candidates.find(p => fs.existsSync(p));
if (!browser) {
  console.error('Edge or Chrome not found. Set BROWSER to its path and try again.');
  process.exit(1);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-icons-'));
try {
  for (const size of SIZES) {
    const page = path.join(work, `icon-${size}.html`);
    fs.writeFileSync(page, `<!DOCTYPE html><html><body style="margin:0;background:transparent">` +
      `<img src="${pathToFileURL(svg)}" width="${size}" height="${size}" style="display:block"></body></html>`);
    const out = path.join(root, 'assets', `icon-${size}.png`);
    execFileSync(browser, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      `--user-data-dir=${path.join(work, 'profile')}`, '--default-background-color=00000000',
      '--allow-file-access-from-files', `--window-size=${size},${size}`, `--screenshot=${out}`,
      pathToFileURL(page).href,
    ], { stdio: 'ignore' });
    console.log(`assets/icon-${size}.png (${fs.statSync(out).size} bytes)`);
  }
  console.log('Done. Bump VERSION in sw.js so installed copies pick up the new icons.');
} finally {
  // The browser can hold its profile folder open for a moment after exiting.
  try {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    console.warn(`Could not remove the temporary folder ${work}; it is safe to delete.`);
  }
}
