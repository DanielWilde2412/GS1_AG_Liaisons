// Viewer: read-only list of GS1 Architecture Group liaisons.
// Vue 3 Options API, loaded from lib/vue.global.prod.js (global `Vue`).

import { indexDataset, filterGroups, sectionsFor, byPerson, formatDate, withInlineContext } from './dataset.js';
import { dataSources } from './source.js';
import config from './config.js';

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
      dataUrl: 'data/liaisons.jsonld',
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
        const sources = dataSources(location, config);
        let lastError;
        for (const [i, source] of sources.entries()) {
          try {
            const [dataRes, contextRes] = await Promise.all([
              fetch(`${source.data}?v=${v}`),
              fetch(`${source.context}?v=${v}`).catch(() => null),
            ]);
            if (!dataRes.ok) throw new Error(`the data file returned HTTP ${dataRes.status}`);
            const dataset = await dataRes.json();
            // A saved copy, or the server's copy when GitHub couldn't be reached, may be out of date.
            this.fromCache = dataRes.headers.get('X-Served-From') === 'cache' || i > 0;
            this.dataset = dataset;
            this.groups = indexDataset(dataset).groups;
            this.pointDataLinksAt(source.data);
            if (contextRes?.ok) this.embedJsonLd(withInlineContext(dataset, await contextRes.json()));
            lastError = null;
            break;
          } catch (e) {
            lastError = e;
          }
        }
        if (lastError) throw lastError;
      } catch (e) {
        const reason = navigator.onLine === false || e instanceof TypeError
          ? 'there is no network connection and no saved copy on this device'
          : e.message;
        this.error = `The liaison list could not be loaded: ${reason}.`;
      } finally {
        this.loading = false;
      }
    },

    // The page's "Data (JSON-LD)" links point at the copy actually shown, so a
    // download is never older than the list on screen.
    pointDataLinksAt(url) {
      this.dataUrl = url;
      document.querySelector('link[rel="alternate"][type="application/ld+json"]')?.setAttribute('href', url);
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
