# GS1 Architecture Group Liaisons

Lists the GS1 Architecture Group liaison for each GSMP work group. It will have a read-only viewer (`index.html`) and an editor for the AG co-chairs (`edit.html`). Both pages read one JSON-LD file, and every change to it is a Git commit.

Status: phases 1 to 4 of the implementation plan are done (repository, data, validation, the viewer, offline use, and the editor). Phase 5 (real GitHub sign-in) has its code in place; it needs the GitHub App set up and a first real save tested.

## Offline use and installing

The viewer can be installed as an app from Chrome or Edge (the **Install app** button, or the install icon in the address bar). It keeps working with no network:

- `sw.js` saves the page, styles, scripts and icons when it first runs.
- The data is always fetched fresh when online, and each copy is saved. With no network, the saved copy is shown with a banner saying it may be out of date.
- `manifest.webmanifest` gives the app its name, colours and icons.

### App icons

`assets/icon.svg` is the master copy of the icon, and the manifest lists it for browsers that can use it. `assets/icon-192.png` and `assets/icon-512.png` are generated from it. They exist only because iPhones and iPads need a PNG home-screen icon, and Chrome and Edge are most reliable with PNG icons when deciding whether the app can be installed.

**Don't edit the PNGs.** Change `icon.svg`, then remake them (this needs Edge or Chrome installed):

```
node scripts/make-icons.js
```

Then bump `VERSION` in `sw.js` (see below).

The machine-readable content of this tool is the data: `data/liaisons.jsonld`, its context and schema, and the same JSON-LD embedded in the page. The icons carry none of it.

### Updating the offline files

**When you change any page, style or script file, bump `VERSION` in `sw.js`.** Otherwise people who have visited before keep the old files. A new file the page loads must also be added to `SHELL` in `sw.js`; `tests/sw.test.js` fails if one is missing.

## Viewer

`index.html` lists the work groups under SMG and MSWG headings, each with its AG liaison(s). It links to each group's Community Room and charter. It also has:

- a search box that matches group names, people, scopes and "interim"
- a **By liaison** tab listing each person and the groups they cover
- a print layout that prints just the table, like the PDF it replaces

The view and search are saved in the address, for example `?view=people&q=harrison`, so a filtered list can be shared as a link.

| File | What it is |
| --- | --- |
| `js/dataset.js` | Data logic: resolving people, grouping, search, the by-person list. No DOM, tested in Node |
| `js/viewer.js` | The Vue 3 (Options API) component |
| `css/style.css`, `palette.css`, `base.css` | The shared GS1 house style. Don't edit these per tool |
| `css/tool.css` | Styles for this tool only |
| `lib/vue.global.prod.js` | Vue 3.5.13, kept here so the page needs no CDN |

To run it locally (it uses ES modules, so it won't open from `file://`):

```
node dev-server.mjs
```

Then open http://localhost:8080/.

## Editor

`edit.html` is for the AG co-chairs. After signing in with GitHub, a co-chair can:

- add, reassign, reorder and remove liaisons, and mark one as interim
- add a work group (pasting its Community Room link fills in the details), edit it, reorder it, or mark it disbanded
- add and rename people
- see the recent change history

Changes are kept in the browser tab, and survive the sign-in redirect, until saved. **Review and save** validates the data with `js/validate.js`, then shows the changes, a line diff and the commit message. Invalid data can't be saved. It saves as a pull request by default, or as a direct commit for someone with push access. If someone else changed the file in the meantime, nothing is saved: the editor offers to download your copy or to reload.

The file is written in the same layout it was read in (2-space JSON, no trailing newline), so a diff shows only what changed.

| File | What it is |
| --- | --- |
| `js/editing.js` | Editing logic: every change, the change summary, commit message, serialising and diff. No DOM, tested in Node |
| `js/github.js` | Sign-in, reading the file and its history, and saving as a commit or pull request. Tested against the mock |
| `js/config.js` | The repository, file, branch and sign-in addresses |
| `js/editor.js` | The Vue 3 (Options API) component |
| `dev/mock-github.js` | An in-memory stand-in for GitHub and the token exchange, for local testing only |

### Trying the editor locally

```
node dev-server.mjs
```

Then open http://localhost:8080/edit.html?mock. `?mock` (only on localhost) points the editor at the mock GitHub in `dev-server.mjs`. **Sign in** then goes through the mock, as a co-chair called `mock-cochair`. Pull requests and commits go to the mock, which resets when the server restarts.

The plan suggested Playwright browser tests. Instead, `tests/github.test.js` runs the sign-in, save, pull request and conflict paths against the mock through the real dev server, and the page itself was checked by hand in a browser against the mock (desktop and 375px phone width). This keeps the repo free of installed dependencies.

## Data

| File | What it is |
| --- | --- |
| `data/liaisons.jsonld` | The dataset: people, work groups, and the liaisons linking them |
| `data/context.jsonld` | JSON-LD context (schema.org plus a small `ag:` namespace) |
| `data/liaisons.schema.json` | JSON Schema for the dataset |

Each liaison points to a person by `@id`. To reassign a liaison, change that one reference. To rename someone, change one person record. Disbanded groups stay in the file with `"status": "disbanded"` and are not deleted.

## Checking the data

You need Node 20 or later. Nothing needs installing.

```
node scripts/check-data.js
node --test "tests/*.test.js"
```

`check-data.js` applies the schema plus the cross-reference rules that JSON Schema can't express:

- every liaison points to someone in the people list
- ids and positions are unique
- no one is listed twice in the same group with the same scope

It also warns about a person who covers no group, or an active group with no liaison. Both checks run in GitHub Actions (`.github/workflows/validate.yml`) on every push and pull request. The editor uses the same `js/validate.js` before each save.

`static-security-gate.yml` is the standard GS1 tool security gate.

## GitHub sign-in

Co-chairs sign in through a GitHub App that can read and write this repository's contents and pull requests. GitHub hands the editor a one-time code, which the editor sends to `oauth-token.php` on the same server. That script adds the App's client secret and swaps the code for a user token that lasts 8 hours (renewed automatically). The token is kept only in the browser tab's `sessionStorage`; **Sign out** clears it. The secret never reaches the browser.

`oauth-token.php` is the only server code, and an agreed exception to the GS1 static-only tool rule: it needs a PHP host (with the curl extension), as the GS1 Glossary editor does. The security gate allows exactly that file at the top of the repository and nothing else. The GS1 audit script still lists it as an error; that is expected.

### The secret

The script reads the App's Client ID and secret from a file **one folder above** the tool on the web server, so it is never inside the site folder or the repository:

```php
<?php
// github-oauth-config.php (shared by all tools in the folder), or
// github-oauth-config-GS1_AG_Liaisons.php (this tool only), one level above the tool folder.
return [
    'GITHUB_CLIENT_ID' => 'Iv23li...',
    'GITHUB_CLIENT_SECRET' => '...',
];
```

Never commit that file; `.gitignore` covers it.

### Callback URLs

GitHub only sends sign-ins back to addresses registered on the App, and they must match exactly. This tool needs:

- `http://localhost:8080/edit.html` for local testing
- the live editor address, for example `https://<host>/GS1_AG_Liaisons/edit.html`

One App's Callback URL list is shared by every tool using it. When adding an address, add it in a new empty box and leave the others exactly as they are.

### Testing sign-in locally

Create `.env.local` in this folder (git-ignored; no quotes or spaces):

```
GITHUB_CLIENT_ID=Iv23li...
GITHUB_CLIENT_SECRET=...
```

Run `node dev-server.mjs` and open http://localhost:8080/edit.html (exactly `localhost`, port 8080). The dev server answers `oauth-token.php` the same way the PHP script does (`dev/oauth-dev-handler.mjs`).

To try saving without touching the live data, use a test branch: open http://localhost:8080/edit.html?branch=editor-test (the branch must exist on GitHub). The editor then reads, commits to and opens pull requests against that branch for this browser tab; the source line shows which branch is in use. `?branch=main` switches back. This only works on localhost.
