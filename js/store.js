// ==========================================================================
// twenty4 — State & localStorage Store (cineglow_watchlist_v1 compatible)
// ==========================================================================

import { STORAGE_KEY, DEFAULT_TABS, DEFAULT_SETTINGS, defaultAspectRatioForItem } from './config.js';

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function makeId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeCastEntry(c) {
  if (!c) return null;
  if (typeof c === 'string') {
    const parts = c.split('—');
    return { name: parts[0].trim(), role: (parts[1] || '').trim(), photo: '' };
  }
  return {
    name: String(c.name || '').trim(),
    role: String(c.role || '').trim(),
    photo: String(c.photo || '').trim()
  };
}

class WatchlistStore {
  constructor() {
    this.state = this._load();
    this.listeners = new Set();
  }

  _defaultState() {
    return {
      schemaVersion: 4,
      tabs: deepClone(DEFAULT_TABS),
      items: [],
      settings: deepClone(DEFAULT_SETTINGS)
    };
  }

  _load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return this._defaultState();
      const parsed = JSON.parse(raw);
      return this._migrate(parsed);
    } catch {
      return this._defaultState();
    }
  }

  _migrate(raw) {
    const base = this._defaultState();
    if (!raw || typeof raw !== 'object') return base;

    const settings = {
      ...base.settings,
      ...(raw.settings || {}),
      apis: {
        ...base.settings.apis,
        ...((raw.settings && raw.settings.apis) || {})
      }
    };

    let tabs = Array.isArray(raw.tabs) && raw.tabs.length > 0
      ? raw.tabs.map(t => ({
          id: t.id || makeId('tab'),
          name: t.name || 'Untitled',
          type: t.type || (t.id === 'books' ? 'book' : t.id === 'intellect' ? 'text' : t.id === 'comics' ? 'comic' : 'media'),
          hasSubTabs: Boolean(t.hasSubTabs),
          subTabs: Array.isArray(t.subTabs) ? t.subTabs : []
        }))
      : base.tabs;

    // Schema v2/v3 -> v4 migration: ensure Movies, Shows, Documentaries & Franchise exist
    if (!raw.schemaVersion || raw.schemaVersion < 4) {
      tabs = tabs.map(t => (t.id === 'movies' && /movies\s*&\s*shows/i.test(t.name) ? { ...t, name: 'Movies' } : t));
      const existingIds = new Set(tabs.map(t => t.id));
      const moviesIdx = tabs.findIndex(t => t.id === 'movies');
      const insertAt = moviesIdx >= 0 ? moviesIdx + 1 : 0;
      const toInsert = [];
      if (!existingIds.has('shows')) {
        toInsert.push(deepClone(DEFAULT_TABS.find(t => t.id === 'shows')));
      }
      if (!existingIds.has('documentaries')) {
        toInsert.push(deepClone(DEFAULT_TABS.find(t => t.id === 'documentaries')));
      }
      if (toInsert.length) tabs.splice(insertAt, 0, ...toInsert);

      const updatedIds = new Set(tabs.map(t => t.id));
      for (const defTab of base.tabs) {
        if (!updatedIds.has(defTab.id)) tabs.push(deepClone(defTab));
      }
    }

    const items = Array.isArray(raw.items)
      ? raw.items.map(it => ({
          ...it,
          aspectRatio: it.aspectRatio || defaultAspectRatioForItem(it),
          cast: Array.isArray(it.cast) ? it.cast.map(normalizeCastEntry).filter(Boolean) : [],
          franchiseEntries: Array.isArray(it.franchiseEntries) ? it.franchiseEntries : []
        }))
      : [];

    return {
      schemaVersion: 4,
      tabs,
      items,
      settings
    };
  }

  _save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore quota or sandboxed storage errors gracefully
    }
    this.listeners.forEach(fn => fn(this.state));
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  getState() {
    return this.state;
  }

  // ---- Tabs CRUD ----
  getTab(tabId) {
    return this.state.tabs.find(t => t.id === tabId) || null;
  }

  createTab({ name, type = 'media', hasSubTabs = false }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return null;
    const tab = {
      id: makeId('tab'),
      name: cleanName,
      type,
      hasSubTabs: Boolean(hasSubTabs),
      subTabs: hasSubTabs ? [{ id: makeId('sub'), name: 'General' }] : []
    };
    this.state.tabs.push(tab);
    this._save();
    return tab;
  }

  renameTab(tabId, newName) {
    const tab = this.getTab(tabId);
    const clean = String(newName || '').trim();
    if (!tab || !clean) return;
    tab.name = clean;
    this._save();
  }

  moveTab(tabId, direction) {
    const idx = this.state.tabs.findIndex(t => t.id === tabId);
    if (idx < 0) return;
    const target = idx + direction;
    if (target < 0 || target >= this.state.tabs.length) return;
    const [tab] = this.state.tabs.splice(idx, 1);
    this.state.tabs.splice(target, 0, tab);
    this._save();
  }

  deleteTab(tabId) {
    if (this.state.tabs.length <= 1) return false;
    this.state.tabs = this.state.tabs.filter(t => t.id !== tabId);
    this.state.items = this.state.items.filter(i => i.tabId !== tabId);
    this._save();
    return true;
  }

  // ---- Sub-Tabs CRUD ----
  createSubTab(tabId, name) {
    const tab = this.getTab(tabId);
    const clean = String(name || '').trim();
    if (!tab || !tab.hasSubTabs || !clean) return null;
    const sub = { id: makeId('sub'), name: clean };
    tab.subTabs.push(sub);
    this._save();
    return sub;
  }

  renameSubTab(tabId, subTabId, newName) {
    const tab = this.getTab(tabId);
    const clean = String(newName || '').trim();
    if (!tab || !clean) return;
    const sub = tab.subTabs.find(s => s.id === subTabId);
    if (!sub) return;
    sub.name = clean;
    this._save();
  }

  deleteSubTab(tabId, subTabId) {
    const tab = this.getTab(tabId);
    if (!tab || !tab.hasSubTabs || tab.subTabs.length <= 1) return false;
    tab.subTabs = tab.subTabs.filter(s => s.id !== subTabId);
    const fallbackId = tab.subTabs[0].id;
    this.state.items.forEach(item => {
      if (item.tabId === tabId && item.subTabId === subTabId) {
        item.subTabId = fallbackId;
      }
    });
    this._save();
    return true;
  }

  // ---- Items CRUD ----
  getItemsForTab(tabId, subTabId = null) {
    return this.state.items.filter(item => {
      if (item.tabId !== tabId) return false;
      if (subTabId && item.subTabId !== subTabId) return false;
      return true;
    });
  }

  getItem(itemId) {
    return this.state.items.find(i => i.id === itemId) || null;
  }

  addItem(itemData) {
    const tab = this.getTab(itemData.tabId) || this.state.tabs[0];
    let subTabId = itemData.subTabId || null;
    if (tab && tab.hasSubTabs) {
      if (!subTabId || !tab.subTabs.some(s => s.id === subTabId)) {
        subTabId = tab.subTabs[0]?.id || null;
      }
    } else {
      subTabId = null;
    }

    const isYouTube = Boolean(itemData.isYouTube);
    const item = {
      id: makeId('item'),
      tabId: tab.id,
      subTabId,
      title: String(itemData.title || 'Untitled').trim(),
      mediaType: itemData.mediaType || tab.type || 'media',
      description: itemData.description || '',
      genres: Array.isArray(itemData.genres) ? itemData.genres : [],
      originalLanguage: itemData.originalLanguage || '',
      cast: Array.isArray(itemData.cast) ? itemData.cast.map(normalizeCastEntry).filter(Boolean) : [],
      ottPlatforms: Array.isArray(itemData.ottPlatforms) ? itemData.ottPlatforms : [],
      // Book fields
      author: itemData.author || '',
      pages: itemData.pages || '',
      seriesName: itemData.seriesName || '',
      seriesTotal: itemData.seriesTotal || '',
      // Link / YouTube / API IDs for refresh
      sourceUrl: itemData.sourceUrl || '',
      isYouTube,
      isPlaylist: Boolean(itemData.isPlaylist),
      sourceProvider: itemData.sourceProvider || 'Manual',
      tmdbId: itemData.tmdbId || null,
      tmdbType: itemData.tmdbType || null,
      tmdbCollectionId: itemData.tmdbCollectionId || null,
      tvmazeId: itemData.tvmazeId || null,
      imdbId: itemData.imdbId || null,
      franchiseEntries: Array.isArray(itemData.franchiseEntries) ? itemData.franchiseEntries : [],
      year: itemData.year || '',
      // Poster, aspect ratio & crop settings
      posterUrl: itemData.posterUrl || '',
      aspectRatio: itemData.aspectRatio || (isYouTube ? '16/9' : '2/3'),
      posterCrop: {
        zoom: itemData.posterCrop?.zoom ?? 100,
        x: itemData.posterCrop?.x ?? 50,
        y: itemData.posterCrop?.y ?? 50
      },
      hdSharpen: itemData.hdSharpen ?? this.state.settings.defaultHdSharpen,
      themeGrade: itemData.themeGrade ?? this.state.settings.defaultThemeGrade,
      createdAt: Date.now()
    };

    this.state.items.unshift(item);
    this._save();
    return item;
  }

  updateItem(itemId, patch) {
    const idx = this.state.items.findIndex(i => i.id === itemId);
    if (idx < 0) return null;
    const next = { ...this.state.items[idx], ...patch };
    if (Array.isArray(next.cast)) {
      next.cast = next.cast.map(normalizeCastEntry).filter(Boolean);
    }
    this.state.items[idx] = next;
    this._save();
    return this.state.items[idx];
  }

  deleteItem(itemId) {
    this.state.items = this.state.items.filter(i => i.id !== itemId);
    this._save();
  }

  // ---- Settings & Backup ----
  updateSettings(patch) {
    this.state.settings = {
      ...this.state.settings,
      ...patch,
      apis: {
        ...this.state.settings.apis,
        ...(patch.apis || {})
      }
    };
    this._save();
  }

  exportJSON() {
    return JSON.stringify(this.state, null, 2);
  }

  importJSON(jsonText, mode = 'replace') {
    const parsed = JSON.parse(jsonText);
    const migrated = this._migrate(parsed);
    if (mode === 'merge') {
      const existingTabIds = new Set(this.state.tabs.map(t => t.id));
      migrated.tabs.forEach(t => {
        if (!existingTabIds.has(t.id)) this.state.tabs.push(t);
      });
      const existingItemIds = new Set(this.state.items.map(i => i.id));
      migrated.items.forEach(i => {
        if (!existingItemIds.has(i.id)) this.state.items.push(i);
      });
      this._save();
    } else {
      this.state = migrated;
      this._save();
    }
    return this.state;
  }

  resetAll() {
    this.state = this._defaultState();
    this._save();
  }
}

export const store = new WatchlistStore();
