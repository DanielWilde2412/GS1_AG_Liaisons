# GS1 Architecture Group Liaisons

Lists the GS1 Architecture Group liaison for each GSMP work group. It will have a read-only viewer (`index.html`) and an editor for the AG co-chairs (`edit.html`). Both pages read one JSON-LD file, and every change to it is a Git commit.

Status: phases 1 to 3 of the implementation plan are done (repository, data, validation, the viewer, and offline use). The editor comes next.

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

It also warns about a person who covers no group, or an active group with no liaison. Both checks run in GitHub Actions (`.github/workflows/validate.yml`) on every push and pull request. Later, the editor will use the same `js/validate.js` before each save.

`static-security-gate.yml` is the standard GS1 tool security gate.

## Hosting note

The editor's GitHub sign-in (phase 5) uses a small `oauth-token.php` token exchange on a PHP-capable host, as the GS1 Glossary editor does. This is an agreed exception to the GS1 static-only tool rule. When phase 5 adds that file, the security gate must be changed to allow that one file.
