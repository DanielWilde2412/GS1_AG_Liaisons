// Editor for the GS1 Architecture Group liaisons dataset.
// Vue 3 Options API, loaded from lib/vue.global.prod.js (global `Vue`).
// Data logic lives in editing.js / dataset.js / validate.js; GitHub calls in github.js.

import config from './config.js';
import { createGitHub, GitHubError } from './github.js';
import * as E from './editing.js';
import { GROUP_SECTIONS, formatDate } from './dataset.js';
import { validateDataset } from './validate.js';

const DRAFT_KEY = 'gs1agliaisons.draft';
const gh = createGitHub(config);

const emptyGroupForm = () => ({ groupType: 'SMG', name: '', alternateName: '', url: '', links: [], note: '', pasted: '' });
const emptyNewLiaison = () => ({ person: '', scope: '', interim: false });

Vue.createApp({
  data() {
    return {
      config,
      loading: true,
      loadError: '',
      base: null,          // { text, sha, commitSha } of the file the edits started from
      baseData: null,      // parsed base, for comparison
      data: null,          // the working copy being edited
      schema: null,
      tab: 'groups',
      message: null,       // { kind: 'error' | 'info' | 'success', text, url? }

      user: null,
      canPush: false,
      signingIn: false,

      editingGroup: null,  // a group @id, 'new', or null
      groupForm: emptyGroupForm(),
      newLiaison: {},      // per group @id: { person, scope, interim }
      renaming: null,      // person @id being renamed
      renameText: '',
      newPersonName: '',

      review: { open: false, mode: 'pr', message: '', saving: false, result: null, conflict: false, error: '' },
      history: { loaded: false, loading: false, items: [], error: '' },
    };
  },

  computed: {
    signedIn() { return !!this.user; },
    people() { return this.data ? E.sortedPeople(this.data) : []; },
    peopleById() { return new Map((this.data?.people || []).map(p => [p['@id'], p])); },
    sections() {
      if (!this.data) return [];
      const groups = [...this.data.workGroups].sort((a, b) => a.position - b.position);
      return GROUP_SECTIONS
        .map(s => ({ ...s, groups: groups.filter(g => g.groupType === s.type && g.status === 'active') }))
        .filter(s => s.groups.length || s.type !== 'sub-team');
    },
    disbanded() {
      return this.data ? this.data.workGroups.filter(g => g.status === 'disbanded').sort((a, b) => a.position - b.position) : [];
    },
    changes() {
      return this.data && this.baseData ? E.describeChanges(this.baseData, this.data) : [];
    },
    prepared() {
      return this.data ? E.prepareForSave(this.baseData, this.data, E.todayIso()) : null;
    },
    preparedText() {
      return this.prepared ? E.serialise(this.prepared, this.base?.text || '') : '';
    },
    validation() {
      return this.prepared && this.schema ? validateDataset(this.prepared, this.schema) : { valid: true, errors: [], warnings: [] };
    },
    diffHunks() {
      return this.review.open && this.base ? E.lineDiff(this.base.text, this.preparedText) : [];
    },
    sourceLabel() {
      return `${config.owner}/${config.repo} · ${config.path} · ${config.branch}${config.mock ? ' (pretend GitHub for testing)' : ''}`;
    },
    lastModified() { return formatDate(this.data?.dateModified); },
  },

  watch: {
    // Runs before the page re-renders, so every group has its "add liaison" form.
    data: {
      deep: true,
      handler() {
        for (const g of this.data?.workGroups || []) {
          if (!this.newLiaison[g['@id']]) this.newLiaison[g['@id']] = emptyNewLiaison();
        }
        this.saveDraft();
      },
    },
  },

  async mounted() {
    window.addEventListener('beforeunload', event => {
      if (this.changes.length && !this.signingIn) { event.preventDefault(); event.returnValue = ''; }
    });
    try {
      if (await gh.completeSignInIfReturning()) this.flash('success', 'Signed in with GitHub.');
    } catch (e) {
      this.flash('error', e.message);
    }
    await Promise.all([this.loadSchema(), this.load()]);
    await this.refreshUser();
  },

  methods: {
    // ---------- messages ----------
    flash(kind, text, url) {
      this.message = { kind, text, url };
    },
    run(fn) {
      try {
        const result = fn();
        this.message = null;
        return result;
      } catch (e) {
        if (e instanceof E.EditError) this.flash('error', e.message);
        else throw e;
        return undefined;
      }
    },

    // ---------- loading ----------
    async loadSchema() {
      const res = await fetch(`data/liaisons.schema.json?v=${Math.floor(Date.now() / 300000)}`);
      this.schema = await res.json();
    },

    async load({ keepDraft = true } = {}) {
      this.loading = true;
      this.loadError = '';
      try {
        const file = await gh.getFile();
        this.base = file;
        this.baseData = JSON.parse(file.text);
        this.data = E.clone(this.baseData);
        if (keepDraft) this.restoreDraft();
        else this.clearDraft();
        this.history.loaded = false;
      } catch (e) {
        this.loadError = e.status === 403
          ? 'GitHub is limiting requests from this network for the moment. Sign in with GitHub, or wait a few minutes and try again.'
          : `The liaison list could not be loaded from GitHub: ${e.message}`;
      } finally {
        this.loading = false;
      }
    },

    async reload() {
      if (this.changes.length && !window.confirm('Reloading discards your unsaved changes. Continue?')) return;
      await this.load({ keepDraft: false });
      this.flash('info', 'Reloaded the latest version from GitHub.');
    },

    // ---------- unsaved changes survive the sign-in round trip ----------
    saveDraft() {
      if (!this.data || !this.base) return;
      if (this.changes.length) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ baseSha: this.base.sha, data: this.data }));
      else sessionStorage.removeItem(DRAFT_KEY);
    },
    restoreDraft() {
      let draft;
      try { draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY)); } catch { draft = null; }
      if (!draft?.data) return;
      if (draft.baseSha === this.base.sha) {
        this.data = draft.data;
        this.flash('info', 'Your unsaved changes from earlier in this session were restored.');
      } else {
        this.downloadText(E.serialise(draft.data, this.base.text), 'liaisons-unsaved-changes.jsonld');
        sessionStorage.removeItem(DRAFT_KEY);
        this.flash('error', 'The list changed on GitHub since your unsaved edits were made, so they could not be restored. They have been downloaded as a file instead.');
      }
    },
    clearDraft() {
      sessionStorage.removeItem(DRAFT_KEY);
    },

    // ---------- GitHub sign-in ----------
    async refreshUser() {
      if (!gh.isSignedIn()) { this.user = null; this.canPush = false; return; }
      try {
        this.user = await gh.getUser();
        this.canPush = (await gh.getRepoAccess()).canPush;
      } catch (e) {
        this.user = null;
        this.canPush = false;
        if (e instanceof GitHubError && e.status === 401) this.flash('error', e.message);
      }
    },
    async signIn() {
      this.signingIn = true;
      this.saveDraft();
      try {
        await gh.signIn();
      } catch (e) {
        this.signingIn = false;
        this.flash('error', e.message);
      }
    },
    signOut() {
      gh.signOut();
      this.user = null;
      this.canPush = false;
      this.flash('info', 'Signed out. Your unsaved changes are still here.');
    },

    // ---------- people ----------
    personName(id) { return this.peopleById.get(id)?.name || id; },
    groupsFor(id) { return E.groupsForPerson(this.data, id); },
    groupLabel(g) { return g.alternateName || g.name; },
    addPerson() {
      const id = this.run(() => E.addPerson(this.data, this.newPersonName));
      if (id) this.newPersonName = '';
    },
    startRename(p) { this.renaming = p['@id']; this.renameText = p.name; },
    saveRename() {
      if (this.run(() => { E.renamePerson(this.data, this.renaming, this.renameText); return true; })) this.renaming = null;
    },
    removePerson(p) { this.run(() => E.removePerson(this.data, p['@id'])); },

    // ---------- work groups ----------
    startAddGroup() {
      this.editingGroup = 'new';
      this.groupForm = emptyGroupForm();
      this.$nextTick(() => document.getElementById('gf-pasted')?.focus());
    },
    startEditGroup(g) {
      this.editingGroup = g['@id'];
      this.groupForm = {
        groupType: g.groupType, name: g.name, alternateName: g.alternateName || '', url: g.url || '',
        links: (g.subjectOf || []).map(l => ({ name: l.name, url: l.url })), note: g.note || '', pasted: '',
      };
      this.$nextTick(() => document.getElementById('gf-name')?.focus());
    },
    cancelGroup() { this.editingGroup = null; },
    usePastedLink() {
      const f = this.groupForm;
      const parsed = E.parseGroupLink(f.pasted);
      if (!parsed) { this.flash('error', 'That doesn’t look like a gs1.org or xchange.gs1.org address.'); return; }
      if (parsed.communityRoom) {
        // The Community Room is kept as the first extra link.
        const room = f.links.find(l => l.name.trim().toLowerCase() === 'community room');
        if (room) room.url = parsed.communityRoom;
        else f.links.unshift({ name: 'Community Room', url: parsed.communityRoom });
        f.groupType = parsed.groupType;
        this.flash('info', `Added the Community Room link and set the type (${parsed.groupType}). Now paste the group’s link on the gs1.org work groups page.`);
      } else {
        f.url = parsed.url;
        this.flash('info', 'Filled in the gs1.org link. Add the Community Room link the same way, then the group’s name and type.');
      }
      f.pasted = '';
    },
    addLink() { this.groupForm.links.push({ name: '', url: '' }); },
    removeLink(i) { this.groupForm.links.splice(i, 1); },
    saveGroup() {
      const f = this.groupForm;
      const ok = this.run(() => {
        if (this.editingGroup === 'new') E.addGroup(this.data, f);
        else E.updateGroup(this.data, this.editingGroup, f);
        return true;
      });
      if (ok) this.editingGroup = null;
    },
    moveGroup(g, dir) { E.moveGroup(this.data, g['@id'], dir); },
    canMove(g, dir) {
      const peers = this.data.workGroups.filter(x => x.groupType === g.groupType && x.status === g.status)
        .sort((a, b) => a.position - b.position);
      const i = peers.indexOf(g) + dir;
      return i >= 0 && i < peers.length;
    },
    setStatus(g, status) { this.run(() => E.setGroupStatus(this.data, g['@id'], status)); },

    // ---------- liaisons ----------
    nl(g) {
      return this.newLiaison[g['@id']] || emptyNewLiaison();
    },
    newLiaisonIsNewPerson(g) {
      const name = this.nl(g).person.trim().toLowerCase();
      return !!name && !this.data.people.some(p => p.name.toLowerCase() === name);
    },
    addLiaison(g) {
      const form = this.nl(g);
      const name = form.person.trim();
      if (!name) { this.flash('error', 'Type or choose a person first.'); return; }
      this.run(() => {
        let person = this.data.people.find(p => p.name.toLowerCase() === name.toLowerCase());
        const personId = person ? person['@id'] : E.addPerson(this.data, name);
        try {
          E.addLiaison(this.data, g['@id'], personId, form);
        } catch (e) {
          if (!person) E.removePerson(this.data, personId); // undo the new person if the assignment failed
          throw e;
        }
        this.newLiaison[g['@id']] = emptyNewLiaison();
      });
    },
    updateLiaison(g, i, changes) {
      const l = g.liaisons[i];
      const next = { person: l.member['@id'], scope: l.scope || '', interim: !!l.interim, startDate: l.startDate || '', ...changes };
      this.run(() => E.updateLiaison(this.data, g['@id'], i, next.person, next));
    },
    removeLiaison(g, i) { this.run(() => E.removeLiaison(this.data, g['@id'], i)); },
    moveLiaison(g, i, dir) { E.moveLiaison(this.data, g['@id'], i, dir); },

    // ---------- files ----------
    downloadText(text, name) {
      const url = URL.createObjectURL(new Blob([text], { type: 'application/ld+json' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    download() {
      this.downloadText(this.preparedText, 'liaisons.jsonld');
    },
    async openLocalFile(event) {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      let parsed;
      try { parsed = JSON.parse(await file.text()); } catch {
        this.flash('error', `${file.name} is not a valid JSON-LD file.`);
        return;
      }
      const check = validateDataset(parsed, this.schema);
      if (!check.valid) {
        const first = check.errors[0];
        this.flash('error', `${file.name} has ${check.errors.length} problem(s), for example ${E.describeProblemPath(parsed, first.path)}: ${first.message}.`);
        return;
      }
      this.data = parsed;
      this.flash('info', `Opened ${file.name}. Its differences from the version on GitHub are shown as unsaved changes.`);
    },

    // ---------- review and save ----------
    openReview() {
      this.review = {
        open: true, mode: 'pr', saving: false, result: null, conflict: false, error: '',
        message: E.commitMessage(this.changes),
      };
      this.$nextTick(() => this.$refs.reviewDialog.showModal());
    },
    closeReview() {
      this.$refs.reviewDialog.close();
      this.review.open = false;
    },
    async save() {
      if (!this.validation.valid || !this.canPush || !this.changes.length) return;
      this.review.saving = true;
      this.review.error = '';
      try {
        const text = this.preparedText;
        const result = await gh.save({
          base: this.base, text, message: this.review.message.trim() + '\n',
          mode: this.review.mode, login: this.user?.login,
        });
        this.review.result = result;
        this.clearDraft();
        if (result.mode === 'commit') {
          this.base = { text, sha: result.sha, commitSha: result.commitSha };
          this.baseData = JSON.parse(text);
          this.data = E.clone(this.baseData);
        } else {
          await this.load({ keepDraft: false });
        }
        this.history.loaded = false;
      } catch (e) {
        if (e.conflict) this.review.conflict = true;
        else this.review.error = e.message;
      } finally {
        this.review.saving = false;
      }
    },
    downloadMine() {
      this.downloadText(this.preparedText, 'liaisons-my-changes.jsonld');
    },
    async discardAndReload() {
      this.closeReview();
      await this.load({ keepDraft: false });
      this.flash('info', 'Loaded the latest version from GitHub. Re-apply your changes, using the downloaded file as a guide.');
    },

    problemPlace(path) {
      return E.describeProblemPath(this.prepared, path);
    },

    // ---------- history ----------
    async showHistory() {
      this.tab = 'history';
      if (this.history.loaded || this.history.loading) return;
      this.history.loading = true;
      this.history.error = '';
      try {
        this.history.items = await gh.getHistory(15);
        this.history.loaded = true;
      } catch (e) {
        this.history.error = `The history could not be loaded: ${e.message}`;
      } finally {
        this.history.loading = false;
      }
    },
    formatDateTime(iso) {
      if (!iso) return '';
      return `${formatDate(iso.slice(0, 10))}, ${iso.slice(11, 16)} UTC`;
    },
  },
}).mount('#app');
