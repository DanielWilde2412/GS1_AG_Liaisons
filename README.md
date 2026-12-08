# GS1 Architecture Group Liaisons

Lists the GS1 Architecture Group liaison for each GSMP work group. It will have a read-only viewer (`index.html`) and an editor for the AG co-chairs (`edit.html`). Both pages read one JSON-LD file, and every change to it is a Git commit.

Status: phases 1 and 2 of the implementation plan are done (repository, data, validation, and the viewer). The PWA (offline use) and the editor come next.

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
