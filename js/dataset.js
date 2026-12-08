// Pure data logic for the liaisons dataset: no DOM, no Vue, no network.
// Shared by the viewer and (later) the editor, and tested in Node.

export const GROUP_SECTIONS = [
  { type: 'SMG', heading: 'Standards Maintenance Groups (SMGs)' },
  { type: 'MSWG', heading: 'Mission-specific Working Groups (MSWGs)' },
  { type: 'sub-team', heading: 'Sub-teams' },
];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

// Lower-case and strip accents, so "troger" finds "Tröger".
export function fold(text) {
  return String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

// "2026-12-08" -> "8 December 2026". Returns the input unchanged if it isn't a date.
export function formatDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return iso || '';
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

// Sort key: surname first ("Tom Eric Schmidt" -> "schmidt tom eric").
export function surnameKey(name) {
  const parts = fold(name).split(/\s+/).filter(Boolean);
  return parts.length > 1 ? `${parts[parts.length - 1]} ${parts.slice(0, -1).join(' ')}` : parts.join('');
}

// Resolve liaison references into people and sort groups by position.
export function indexDataset(data) {
  const people = new Map((data.people || []).map(p => [p['@id'], p]));
  const groups = [...(data.workGroups || [])]
    .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity))
    .map(g => ({
      id: g['@id'],
      type: g.groupType,
      name: g.name,
      label: g.alternateName || g.name,
      url: g.url,
      links: g.subjectOf || [],
      status: g.status,
      note: g.note || '',
      liaisons: (g.liaisons || []).map(l => ({
        person: people.get(l.member['@id']) || { '@id': l.member['@id'], name: l.member['@id'] },
        scope: l.scope || '',
        interim: l.interim === true,
        startDate: l.startDate || '',
      })),
    }));
  return { people, groups };
}

function groupText(g) {
  return fold([g.label, g.name, g.type, g.note].join(' '));
}

function liaisonText(l) {
  return fold([l.person.name, l.scope, l.interim ? 'interim' : ''].join(' '));
}

// Every word of the query must appear somewhere in the group or its liaisons.
export function matchesGroup(g, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = `${groupText(g)} ${g.liaisons.map(liaisonText).join(' ')}`;
  return words.every(w => text.includes(w));
}

export function filterGroups(groups, query, status = 'active') {
  return groups.filter(g => g.status === status && matchesGroup(g, query));
}

// Split groups into the headed sections, dropping empty ones.
export function sectionsFor(groups) {
  const known = new Set(GROUP_SECTIONS.map(s => s.type));
  const sections = GROUP_SECTIONS.map(s => ({ ...s, groups: groups.filter(g => g.type === s.type) }));
  const other = groups.filter(g => !known.has(g.type));
  if (other.length) sections.push({ type: 'other', heading: 'Other groups', groups: other });
  return sections.filter(s => s.groups.length);
}

// One entry per person with the active groups they cover, sorted by surname.
// With a query: a person whose name matches keeps all their groups;
// otherwise only the groups that match are kept.
export function byPerson(groups, query = '') {
  const entries = new Map();
  for (const g of groups) {
    if (g.status !== 'active') continue;
    for (const l of g.liaisons) {
      const id = l.person['@id'];
      if (!entries.has(id)) entries.set(id, { person: l.person, roles: [] });
      entries.get(id).roles.push({ group: g, scope: l.scope, interim: l.interim });
    }
  }
  const words = fold(query).split(/\s+/).filter(Boolean);
  const result = [];
  for (const e of entries.values()) {
    if (!words.length || words.every(w => fold(e.person.name).includes(w))) {
      result.push(e);
      continue;
    }
    const roles = e.roles.filter(r => {
      const text = `${fold(e.person.name)} ${groupText(r.group)} ${fold(r.scope)} ${r.interim ? 'interim' : ''}`;
      return words.every(w => text.includes(w));
    });
    if (roles.length) result.push({ ...e, roles });
  }
  return result.sort((a, b) => surnameKey(a.person.name).localeCompare(surnameKey(b.person.name)));
}

// The dataset with its relative "@context": "context.jsonld" replaced by the
// context itself, so it can be embedded in the page as a JSON-LD block.
export function withInlineContext(data, contextDoc) {
  return { ...data, '@context': contextDoc['@context'] };
}
