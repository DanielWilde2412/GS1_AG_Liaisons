// Viewer: read-only list of GS1 Architecture Group liaisons.
// Vue 3 Options API, loaded from lib/vue.global.prod.js (global `Vue`).

import { indexDataset, filterGroups, sectionsFor, byPerson, formatDate, withInlineContext } from './dataset.js';

const DATA_URL = 'data/liaisons.jsonld';
const CONTEXT_URL = 'data/context.jsonld';
const VIEWS = ['groups', 'people'];

// Read-only fetches change their URL every 5 minutes, so browsers and proxies
// can't serve a stale copy for longer than that (no .htaccess cache rules).
const cacheBucket = () => Math.floor(Date.now() / 300000);

// Offline support (sw.js). Not available from file:// or on old browsers.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* the page works without it */ });
}

// Chrome and Edge offer installation through this event; keep it for the Install button.
let installPrompt = null;
const app = Vue.createApp({
  data() {
    return {
      loading: true,
      error: '',
      dataset: null,
      groups: [],
      view: 'groups',
      query: '',
      fromCache: false,
      canInstall: false,
    };
  },

  computed: {
    activeGroups() {
      return this.groups.filter(g => g.status === 'active');
    },
    shownGroups() {
      return filterGroups(this.groups, this.query, 'active');
    },
    sections() {
      return sectionsFor(this.shownGroups);
    },
    disbandedGroups() {
      return filterGroups(this.groups, this.query, 'disbanded');
    },
    people() {
      return byPerson(this.groups, this.query);
    },
    allPeopleCount() {
      return byPerson(this.groups).length;
    },
    lastModified() {
      return formatDate(this.dataset?.dateModified);
    },
    resultSummary() {
      if (this.loading || this.error) return '';
      if (this.view === 'groups') {
        const n = this.shownGroups.length, total = this.activeGroups.length;
        return this.query ? `Showing ${n} of ${total} work groups` : `${total} work groups`;
      }
      const n = this.people.length, total = this.allPeopleCount;
      return this.query ? `Showing ${n} of ${total} liaisons` : `${total} liaisons`;
    },
  },

  watch: {
    view() { this.syncUrl(); },
    query() { this.syncUrl(); },
  },

  mounted() {
    const params = new URLSearchParams(location.search);
    if (VIEWS.includes(params.get('view'))) this.view = params.get('view');
    this.query = params.get('q') || '';
    this.load();
    this.canInstall = installPrompt !== null;

    // Back online after showing a saved copy: fetch the live list again.
    window.addEventListener('online', () => { if (this.fromCache) this.load(); });
  },

  methods: {
    async load() {
      this.loading = true;
      this.error = '';
      try {
        const v = cacheBucket();
        const [dataRes, contextRes] = await Promise.all([
          fetch(`${DATA_URL}?v=${v}`),
          fetch(`${CONTEXT_URL}?v=${v}`),
        ]);
        if (!dataRes.ok) throw new Error(`the data file returned HTTP ${dataRes.status}`);
        this.fromCache = dataRes.headers.get('X-Served-From') === 'cache';
        this.dataset = await dataRes.json();
        this.groups = indexDataset(this.dataset).groups;
        if (contextRes.ok) this.embedJsonLd(withInlineContext(this.dataset, await contextRes.json()));
      } catch (e) {
        const reason = navigator.onLine === false || e instanceof TypeError
          ? 'there is no network connection and no saved copy on this device'
          : e.message;
        this.error = `The liaison list could not be loaded: ${reason}.`;
      } finally {
        this.loading = false;
      }
    },

    // Machine-readable copy of the data for search engines and other tools.
    embedJsonLd(doc) {
      const script = document.createElement('script');
      script.type = 'application/ld+json';
      script.id = 'dataset-jsonld';
      script.textContent = JSON.stringify(doc).replace(/</g, '\\u003c');
      document.getElementById('dataset-jsonld')?.remove();
      document.head.appendChild(script);
    },

    syncUrl() {
      const params = new URLSearchParams();
      if (this.view !== 'groups') params.set('view', this.view);
      if (this.query) params.set('q', this.query);
      const qs = params.toString();
      history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
    },

    setView(view, focus = false) {
      this.view = view;
      if (focus) this.$nextTick(() => document.getElementById(`tab-${view}`)?.focus());
    },

    // Left/Right/Home/End move between tabs, as in the WAI-ARIA tabs pattern.
    onTabKey(event) {
      const i = VIEWS.indexOf(this.view);
      const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: VIEWS.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      this.setView(VIEWS[(next + VIEWS.length) % VIEWS.length], true);
    },

    clearSearch() {
      this.query = '';
      this.$refs.search?.focus();
    },

    print() {
      window.print();
    },

    async install() {
      if (!installPrompt) return;
      installPrompt.prompt();
      await installPrompt.userChoice;
      installPrompt = null;
      this.canInstall = false;
    },
  },
});
const vm = app.mount('#app');

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  vm.canInstall = true;
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  vm.canInstall = false;
});
