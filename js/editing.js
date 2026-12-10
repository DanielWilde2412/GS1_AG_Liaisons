// Pure editing logic for the liaisons dataset: no DOM, no Vue, no network.
// Every function takes the raw dataset object (as in data/liaisons.jsonld)
// and changes it in place, so the editor can keep one working copy and
// compare it with the copy it loaded. Tested in tests/editing.test.js.

import { surnameKey } from './dataset.js';

export const GROUP_TYPES = ['SMG', 'MSWG', 'sub-team'];

// Key order for new objects, matching the seed file so diffs stay small.
const GROUP_KEYS = ['@id', '@type', 'groupType', 'name', 'alternateName', 'url', 'subjectOf', 'status', 'position', 'note', 'liaisons'];
const LIAISON_KEYS = ['@type', 'member', 'scope', 'interim', 'startDate'];

export class EditError extends Error {}

const clean = s => String(s ?? '').trim().replace(/\s+/g, ' ');

function ordered(obj, keys) {
  const out = {};
  for (const k of keys) if (obj[k] !== undefined) out[k] = obj[k];
  for (const k of Object.keys(obj)) if (!(k in out) && obj[k] !== undefined) out[k] = obj[k];
  return out;
}

export function clone(data) {
  return JSON.parse(JSON.stringify(data));
}

// "Tom Eric Schröder" -> "tom-eric-schroder"
export function slugify(text) {
  return String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item';
}

function allIds(data) {
  return new Set([...(data.people || []), ...(data.workGroups || [])].map(x => x['@id']));
}

export function uniqueId(data, base) {
  const ids = allIds(data);
  let id = `#${slugify(base)}`;
  for (let n = 2; ids.has(id); n++) id = `#${slugify(base)}-${n}`;
  return id;
}

export const findGroup = (data, id) => data.workGroups.find(g => g['@id'] === id);
export const findPerson = (data, id) => data.people.find(p => p['@id'] === id);
const groupLabel = g => g.alternateName || g.name;

function requireGroup(data, id) {
  const g = findGroup(data, id);
  if (!g) throw new EditError(`No work group ${id}`);
  return g;
}

function requirePerson(data, id) {
  const p = findPerson(data, id);
  if (!p) throw new EditError(`No person ${id}`);
  return p;
}

// ---------- people ----------

export function addPerson(data, name) {
  const n = clean(name);
  if (!n) throw new EditError('Enter the person’s name.');
  const existing = data.people.find(p => p.name.toLowerCase() === n.toLowerCase());
  if (existing) throw new EditError(`${n} is already in the people list.`);
  const id = uniqueId(data, n);
  data.people.push({ '@id': id, '@type': 'Person', name: n });
  return id;
}

export function renamePerson(data, id, name) {
  const p = requirePerson(data, id);
  const n = clean(name);
  if (!n) throw new EditError('Enter the person’s name.');
  if (data.people.some(o => o !== p && o.name.toLowerCase() === n.toLowerCase())) {
    throw new EditError(`${n} is already in the people list.`);
  }
  p.name = n; // the @id stays the same, so every liaison keeps pointing at them
}

// Groups (active or disbanded) where this person is a liaison.
export function groupsForPerson(data, id) {
  return data.workGroups.filter(g => (g.liaisons || []).some(l => l.member['@id'] === id));
}

export function removePerson(data, id) {
  requirePerson(data, id);
  const used = groupsForPerson(data, id);
  if (used.length) {
    throw new EditError(`Remove them as liaison for ${used.map(groupLabel).join(', ')} first.`);
  }
  data.people = data.people.filter(p => p['@id'] !== id);
}

// ---------- work groups ----------

// Each group's main link is its panel on the public gs1.org work groups page,
// addressed by the panel's id, for example #EDI. Opened fresh, the page
// scrolls to that panel and expands it.
export const WORK_GROUPS_PAGE = 'https://www.gs1.org/standards/development-work-groups';

// Reads what it can from a pasted address:
//   gs1.org work groups page with #id  -> { url }            (the main link)
//   Community Room on xchange.gs1.org  -> { communityRoom, groupType }
//   any other https gs1.org address    -> { url }
export function parseGroupLink(text) {
  let url;
  try { url = new URL(String(text).trim()); } catch { return null; }
  const m = /^\/cr\/gsmp\/(smg|mswg)\/([a-z0-9-]+)\/?$/i.exec(url.pathname);
  if (url.hostname === 'xchange.gs1.org' && m) {
    return { communityRoom: `https://xchange.gs1.org/cr/gsmp/${m[1].toLowerCase()}/${m[2]}`, groupType: m[1].toUpperCase() };
  }
  if (!/(^|\.)gs1\.org$/.test(url.hostname) || url.protocol !== 'https:') return null;
  if (/^\/standards\/development-work-groups\/?$/.test(url.pathname) && url.hash.length > 1) {
    return { url: WORK_GROUPS_PAGE + url.hash };
  }
  return { url: url.href };
}

// schema.org type for an extra link: a PDF is a DigitalDocument, anything else a WebPage.
export function linkType(url) {
  return /\.pdf($|[?#])/i.test(url) ? 'DigitalDocument' : 'WebPage';
}

function cleanLinks(links) {
  return (links || [])
    .map(l => ({ '@type': linkType(clean(l.url)), name: clean(l.name), url: clean(l.url) }))
    .filter(l => l.name || l.url);
}

function isWebAddress(text) {
  try { return new URL(text).protocol === 'https:' && /^https:\/\//.test(text); } catch { return false; }
}

function applyGroupFields(g, f) {
  const name = clean(f.name);
  if (!name) throw new EditError('Enter the work group’s official name.');
  if (!GROUP_TYPES.includes(f.groupType)) throw new EditError('Choose the group type.');
  const url = clean(f.url);
  if (!url) throw new EditError('Enter the group’s link on the gs1.org work groups page.');
  if (!isWebAddress(url)) throw new EditError('The gs1.org link must be a full web address starting with https://');
  const links = cleanLinks(f.links);
  for (const l of links) {
    if (!l.name || !l.url) throw new EditError('Each extra link needs both a name and an address.');
    if (!isWebAddress(l.url)) throw new EditError(`The address for “${l.name}” must be a full web address starting with https://`);
  }
  g.groupType = f.groupType;
  g.name = name;
  g.alternateName = clean(f.alternateName) || name;
  g.url = url;
  if (links.length) g.subjectOf = links; else delete g.subjectOf;
  const note = clean(f.note);
  if (note) g.note = note; else delete g.note;
}

export function addGroup(data, fields) {
  const g = { '@type': 'Organization', status: 'active', liaisons: [] };
  applyGroupFields(g, fields);
  g['@id'] = uniqueId(data, `${g.alternateName}`);
  g.position = Math.max(0, ...data.workGroups.map(x => x.position || 0)) + 1;
  data.workGroups.push(ordered(g, GROUP_KEYS));
  return g['@id'];
}

export function updateGroup(data, id, fields) {
  const g = requireGroup(data, id);
  const keysBefore = Object.keys(g);
  applyGroupFields(g, fields);
  const i = data.workGroups.indexOf(g);
  data.workGroups[i] = ordered(g, mergeKeyOrder(keysBefore, GROUP_KEYS));
}

// Keep `existing` key order, and slot each canonical key it lacks in after
// the nearest canonical key before it (so a new note goes after position).
export function mergeKeyOrder(existing, canonical) {
  const result = [...existing];
  canonical.forEach((key, ci) => {
    if (result.includes(key)) return;
    let at = 0;
    for (let p = ci - 1; p >= 0; p--) {
      const idx = result.indexOf(canonical[p]);
      if (idx !== -1) { at = idx + 1; break; }
    }
    result.splice(at, 0, key);
  });
  return result;
}

export function setGroupStatus(data, id, status) {
  if (!['active', 'disbanded'].includes(status)) throw new EditError(`Unknown status ${status}`);
  requireGroup(data, id).status = status;
}

// Swap with the nearest group of the same type above (-1) or below (+1).
// Only the two positions change, so the saved diff stays small.
export function moveGroup(data, id, direction) {
  const g = requireGroup(data, id);
  const peers = data.workGroups
    .filter(x => x.groupType === g.groupType && x.status === g.status)
    .sort((a, b) => a.position - b.position);
  const other = peers[peers.indexOf(g) + direction];
  if (!other) return false;
  [g.position, other.position] = [other.position, g.position];
  return true;
}

// ---------- liaisons ----------

function buildLiaison(personId, { scope, interim, startDate } = {}) {
  const l = { '@type': 'Role', member: { '@id': personId } };
  if (clean(scope)) l.scope = clean(scope);
  if (interim) l.interim = true;
  if (clean(startDate)) l.startDate = clean(startDate);
  return ordered(l, LIAISON_KEYS);
}

export function addLiaison(data, groupId, personId, options = {}) {
  const g = requireGroup(data, groupId);
  requirePerson(data, personId);
  const l = buildLiaison(personId, options);
  if (g.liaisons.some(x => x.member['@id'] === personId && (x.scope || '') === (l.scope || ''))) {
    throw new EditError(`${findPerson(data, personId).name} is already a liaison for this group${l.scope ? ` (${l.scope})` : ''}.`);
  }
  g.liaisons.push(l);
}

export function updateLiaison(data, groupId, index, personId, options = {}) {
  const g = requireGroup(data, groupId);
  if (!g.liaisons[index]) throw new EditError('No such liaison.');
  requirePerson(data, personId);
  const l = buildLiaison(personId, options);
  if (g.liaisons.some((x, i) => i !== index && x.member['@id'] === personId && (x.scope || '') === (l.scope || ''))) {
    throw new EditError(`${findPerson(data, personId).name} is already a liaison for this group${l.scope ? ` (${l.scope})` : ''}.`);
  }
  g.liaisons[index] = l;
}

export function removeLiaison(data, groupId, index) {
  const g = requireGroup(data, groupId);
  if (!g.liaisons[index]) throw new EditError('No such liaison.');
  g.liaisons.splice(index, 1);
}

export function moveLiaison(data, groupId, index, direction) {
  const g = requireGroup(data, groupId);
  const j = index + direction;
  if (j < 0 || j >= g.liaisons.length) return false;
  [g.liaisons[index], g.liaisons[j]] = [g.liaisons[j], g.liaisons[index]];
  return true;
}

// ---------- describing changes ----------

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function liaisonPhrase(data, l) {
  const name = findPerson(data, l.member['@id'])?.name || l.member['@id'];
  const bits = [l.scope, l.interim ? 'interim' : ''].filter(Boolean);
  return bits.length ? `${name} (${bits.join(', ')})` : name;
}

const interimChange = l => (l.interim ? 'now interim' : 'no longer interim');

// Plain-language list of what changed between two versions of the dataset,
// for example "Web Technology SMG: added Terry Burton".
export function describeChanges(before, after) {
  const out = [];
  const beforePeople = new Map(before.people.map(p => [p['@id'], p]));
  const afterPeople = new Map(after.people.map(p => [p['@id'], p]));
  for (const [id, p] of afterPeople) {
    const old = beforePeople.get(id);
    if (!old) out.push(`Added person ${p.name}`);
    else if (old.name !== p.name) out.push(`Renamed ${old.name} to ${p.name}`);
  }
  for (const [id, p] of beforePeople) if (!afterPeople.has(id)) out.push(`Removed person ${p.name}`);

  const beforeGroups = new Map(before.workGroups.map(g => [g['@id'], g]));
  const afterGroups = new Map(after.workGroups.map(g => [g['@id'], g]));
  let reordered = false;

  for (const [id, g] of afterGroups) {
    const old = beforeGroups.get(id);
    const label = groupLabel(g);
    if (!old) {
      const who = g.liaisons.map(l => liaisonPhrase(after, l)).join(', ');
      out.push(`Added work group ${label} (${g.groupType})${who ? ` with ${who}` : ''}`);
      continue;
    }
    if (old.status !== g.status) out.push(g.status === 'disbanded' ? `${label}: marked as disbanded` : `${label}: restored`);
    if (groupLabel(old) !== label) out.push(`${groupLabel(old)}: short name changed to ${label}`);
    if (old.name !== g.name) out.push(`${label}: official name changed to ${g.name}`);
    if (old.groupType !== g.groupType) out.push(`${label}: type changed from ${old.groupType} to ${g.groupType}`);
    if (old.url !== g.url) out.push(`${label}: gs1.org link changed`);
    if (!sameJson(old.subjectOf || [], g.subjectOf || [])) out.push(`${label}: other links changed`);
    if ((old.note || '') !== (g.note || '')) out.push(g.note ? `${label}: note ${old.note ? 'changed' : 'added'}` : `${label}: note removed`);
    if (old.position !== g.position) reordered = true;

    const key = l => `${l.member['@id']}|${l.scope || ''}`;
    const oldByPerson = new Map(old.liaisons.map(l => [l.member['@id'], l]));
    const oldKeys = new Set(old.liaisons.map(key));
    const newKeys = new Set(g.liaisons.map(key));
    const handled = new Set();
    for (const l of g.liaisons) {
      if (oldKeys.has(key(l))) {
        const prev = old.liaisons.find(o => key(o) === key(l));
        if (!!prev.interim !== !!l.interim) {
          // Name and scope only: "(interim)" here would read "X (interim) now interim".
          out.push(`${label}: ${liaisonPhrase(after, { ...l, interim: false })} ${interimChange(l)}`);
        }
        continue;
      }
      // Same person, different scope: describe as a scope change, not remove + add.
      const prev = oldByPerson.get(l.member['@id']);
      if (prev && !newKeys.has(key(prev)) && !handled.has(key(prev))) {
        handled.add(key(prev));
        const name = findPerson(after, l.member['@id'])?.name || l.member['@id'];
        const scope = !prev.scope ? `scope set to "${l.scope}"`
          : !l.scope ? `scope "${prev.scope}" removed`
          : `scope changed from "${prev.scope}" to "${l.scope}"`;
        out.push(`${label}: ${name} ${scope}${!!prev.interim !== !!l.interim ? `, ${interimChange(l)}` : ''}`);
        continue;
      }
      out.push(`${label}: added ${liaisonPhrase(after, l)}`);
    }
    for (const l of old.liaisons) {
      if (!newKeys.has(key(l)) && !handled.has(key(l))) out.push(`${label}: removed ${liaisonPhrase(before, l)}`);
    }
    if (!sameJson(old.liaisons.filter(l => newKeys.has(key(l))).map(key), g.liaisons.filter(l => oldKeys.has(key(l))).map(key))) {
      out.push(`${label}: liaison order changed`);
    }
  }
  for (const [id, g] of beforeGroups) if (!afterGroups.has(id)) out.push(`Deleted work group ${groupLabel(g)}`);
  if (reordered) out.push('Work group order changed');
  return out;
}

// One-line commit title from the change list.
export function commitTitle(changes) {
  if (!changes.length) return 'Liaisons: no changes';
  if (changes.length === 1) return `Liaisons: ${changes[0]}`;
  return `Liaisons: ${changes[0]} and ${changes.length - 1} more change${changes.length > 2 ? 's' : ''}`;
}

export function commitMessage(changes) {
  const title = commitTitle(changes);
  return changes.length > 1 ? `${title}\n\n${changes.map(c => `- ${c}`).join('\n')}\n` : `${title}\n`;
}

// ---------- saving ----------

// Writes the dataset in the same layout as the file it came from (2-space
// JSON, same trailing newline or not), so a save only touches edited lines.
export function serialise(data, originalText = '') {
  const endsWithNewline = originalText ? /\n$/.test(originalText) : true;
  return JSON.stringify(data, null, 2) + (endsWithNewline ? '\n' : '');
}

// Copy of the dataset ready to save: dateModified set to `today` when
// anything changed.
export function prepareForSave(before, after, today) {
  const out = clone(after);
  if (describeChanges(before, after).length) out.dateModified = today;
  return out;
}

export function todayIso(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

// ---------- line diff for the review dialog ----------

// Line-by-line diff (longest common subsequence). Returns hunks of
// { type: ' ' | '-' | '+', text } with `context` unchanged lines around changes.
export function lineDiff(beforeText, afterText, context = 2) {
  const a = beforeText.replace(/\n$/, '').split('\n');
  const b = afterText.replace(/\n$/, '').split('\n');
  // Trim the common start and end first; the middle is usually small.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const midA = a.slice(start, endA), midB = b.slice(start, endB);
  const n = midA.length, m = midB.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = midA[i] === midB[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const lines = a.slice(0, start).map(text => ({ type: ' ', text }));
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && midA[i] === midB[j]) { lines.push({ type: ' ', text: midA[i] }); i++; j++; }
    // On a tie, show the removed line before the added one, as diffs usually do.
    else if (i < n && (j >= m || lcs[i + 1][j] >= lcs[i][j + 1])) { lines.push({ type: '-', text: midA[i] }); i++; }
    else { lines.push({ type: '+', text: midB[j] }); j++; }
  }
  for (let k = endA; k < a.length; k++) lines.push({ type: ' ', text: a[k] });

  // Keep only changed lines and their context, split into hunks.
  const keep = lines.map(() => false);
  lines.forEach((l, k) => {
    if (l.type !== ' ') for (let d = -context; d <= context; d++) if (lines[k + d]) keep[k + d] = true;
  });
  const hunks = [];
  let current = null;
  lines.forEach((l, k) => {
    if (!keep[k]) { current = null; return; }
    if (!current) hunks.push(current = []);
    current.push({ type: l.type, text: l.text });
  });
  return hunks;
}

// "/workGroups/6/subjectOf/0/url" -> "GS1 EDI SMG, link 1 address", for
// showing validation problems to co-chairs in plain words.
const FIELD_NAMES = {
  url: 'gs1.org link', name: 'official name', alternateName: 'short name', groupType: 'type',
  status: 'status', position: 'position', note: 'note', scope: 'scope', interim: 'interim', startDate: 'start date',
  dateModified: 'last-updated date', '@id': 'id',
};
export function describeProblemPath(data, path) {
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'workGroups' && data.workGroups?.[parts[1]]) {
    const g = data.workGroups[parts[1]];
    const out = [groupLabel(g)];
    if (parts[2] === 'subjectOf') out.push(`link ${Number(parts[3]) + 1}${parts[4] === 'url' ? ' address' : parts[4] === 'name' ? ' name' : ''}`);
    else if (parts[2] === 'liaisons') {
      const l = g.liaisons?.[parts[3]];
      const who = l && findPerson(data, l.member?.['@id'])?.name;
      out.push(who ? `liaison ${who}` : `liaison ${Number(parts[3]) + 1}`);
      if (parts[4] && parts[4] !== 'member') out.push(FIELD_NAMES[parts[4]] || parts[4]);
    } else if (parts[2]) out.push(FIELD_NAMES[parts[2]] || parts[2]);
    return out.join(', ');
  }
  if (parts[0] === 'people' && data.people?.[parts[1]]) {
    const field = parts[2] === 'name' ? 'name' : FIELD_NAMES[parts[2]] || parts[2];
    return `person ${data.people[parts[1]].name || Number(parts[1]) + 1}${parts[2] ? `, ${field}` : ''}`;
  }
  return parts.length ? parts.map(p => FIELD_NAMES[p] || p).join(', ') : 'the file';
}

// People sorted by surname, for pickers.
export function sortedPeople(data) {
  return [...data.people].sort((x, y) => surnameKey(x.name).localeCompare(surnameKey(y.name)));
}
