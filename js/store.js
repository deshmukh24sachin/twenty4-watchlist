// ==========================================================================
// twenty4 — State & localStorage Store (Schema v5, cineglow_watchlist_v1)
// ==========================================================================

import {
  STORAGE_KEY,
  DEFAULT_TABS,
  DEFAULT_SETTINGS,
  DEFAULT_CUSTOM_GENRES,
  DEFAULT_RATING_SYSTEM,
  defaultAspectRatioForItem
} from './config.js';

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

function normalizeFranchiseEntry(en) {
  if (!en || typeof en !== 'object') return null;
  return {
    ...en,
    id: en.id || makeId('fe'),
    title: String(en.title || 'Untitled').trim(),
    entryType: en.entryType || 'Movie',
    genres: Array.isArray(en.genres) ? en.genres : [],
    customGenres: Array.isArray(en.customGenres) ? en.customGenres : [],
    rating: en.rating || '',
    runtime: en.runtime || null,
    episodeRuntime: en.episodeRuntime || null,
    seasons: en.seasons || null,
    episodes: en.episodes || null,
    cast: Array.isArray(en.cast) ? en.cast.map(normalizeCastEntry).filter(Boolean) : [],
    ottPlatforms: Array.isArray(en.ottPlatforms) ? en.ottPlatforms : [],
    aspectRatio: en.aspectRatio || (en.isYouTube ? '16/9' : '2/3'),
    posterCrop: {
      zoom: en.posterCrop?.zoom ?? 100,
      x: en.posterCrop?.x ?? 50,
      y: en.posterCrop?.y ?? 50
    }
  };
}

class WatchlistStore {
  constructor() {
    this.state = this._load();
    this.listeners = new Set();
  }

  _defaultState() {
    return {
      schemaVersion: 5,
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

    const rawSettings = raw.settings || {};
    const customGenres = Array.isArray(rawSettings.customGenres) && rawSettings.customGenres.length > 0
      ? rawSettings.customGenres
      : [...DEFAULT_CUSTOM_GENRES];

    const ratingSystem = rawSettings.ratingSystem && Array.isArray(rawSettings.ratingSystem.tiers) && rawSettings.ratingSystem.tiers.length > 0
      ? deepClone(rawSettings.ratingSystem)
      : deepClone(DEFAULT_RATING_SYSTEM);

    const settings = {
      ...base.settings,
      ...rawSettings,
      customGenres,
      ratingSystem,
      apis: {
        ...base.settings.apis,
        ...(rawSettings.apis || {})
      }
    };

    let tabs = Array.isArray(raw.tabs) && raw.tabs.length > 0
      ? raw.tabs.map(t => ({
          id: t.id || makeId('tab'),
          name: t.name || 'Untitled',
          type: t.type || (t.id === 'books' ? 'book' : t.id === 'intellect' ? 'text' : t.id === 'comics' ? 'comic' : t.id === 'franchise' ? 'franchise' : 'media'),
          hasSubTabs: Boolean(t.hasSubTabs),
          subTabs: Array.isArray(t.subTabs) ? t.subTabs : []
        }))
      : base.tabs;

    // Schema v2/v3 -> v4 migration
    if (!raw.schemaVersion || raw.schemaVersion < 4) {
      tabs = tabs.map(t => (t.id === 'movies' && /movies\s*&\s*shows/i.test(t.name) ? { ...t, name: 'Movies' } : t));
      const existingIds = new Set(tabs.map(t => t.id));
      const moviesIdx = tabs.findIndex(t => t.id === 'movies');
      const insertAt = moviesIdx >= 0 ? moviesIdx + 1 : 0;
      const toInsert = [];
      if (!existingIds.has('shows')) toInsert.push(deepClone(DEFAULT_TABS.find(t => t.id === 'shows')));
      if (!existingIds.has('documentaries')) toInsert.push(deepClone(DEFAULT_TABS.find(t => t.id === 'documentaries')));
      if (toInsert.length) tabs.splice(insertAt, 0, ...toInsert);

      const updatedIds = new Set(tabs.map(t => t.id));
      for (const defTab of base.tabs) {
        if (!updatedIds.has(defTab.id)) tabs.push(deepClone(defTab));
      }
    }

    // Schema v4 -> v5 migration: ensure separate Anime tab exists right after Franchise
    if (!raw.schemaVersion || raw.schemaVersion < 5) {
      const hasAnime = tabs.some(t => t.id === 'anime' || /^anime$/i.test(t.name));
      if (!hasAnime) {
        const animeDef = deepClone(DEFAULT_TABS.find(t => t.id === 'anime'));
        const franIdx = tabs.findIndex(t => t.id === 'franchise');
        if (franIdx >= 0) tabs.splice(franIdx + 1, 0, animeDef);
        else tabs.push(animeDef);
      }
    }

    const items = Array.isArray(raw.items)
      ? raw.items.map(it => ({
          ...it,
          listMode: it.listMode === 'finished' ? 'finished' : 'finish',
          rating: it.rating || '',
          customGenres: Array.isArray(it.customGenres) ? it.customGenres : [],
          franchiseOrderMode: it.franchiseOrderMode === 'ordered' ? 'ordered' : 'unordered',
          aspectRatio: it.aspectRatio || defaultAspectRatioForItem(it),
          cast: Array.isArray(it.cast) ? it.cast.map(normalizeCastEntry).filter(Boolean) : [],
          franchiseEntries: Array.isArray(it.franchiseEntries)
            ? it.franchiseEntries.map(normalizeFranchiseEntry).filter(Boolean)
            : []
        }))
      : [];

    return {
      schemaVersion: 5,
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
  getItemsForTab(tabId, subTabId = null, listMode = null) {
    return this.state.items.filter(item => {
      if (item.tabId !== tabId) return false;
      if (listMode && (item.listMode || 'finish') !== listMode) return false;
      if (subTabId && item.subTabId !== subTabId) return false;
      return true;
    });
  }

  getItem(itemId) {
    return this.state.items.find(i => i.id === itemId) || null;
  }

  _buildItemRecord(itemData) {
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
    return {
      id: makeId('item'),
      listMode: itemData.listMode === 'finished' ? 'finished' : 'finish',
      tabId: tab.id,
      subTabId,
      title: String(itemData.title || 'Untitled').trim(),
      mediaType: itemData.mediaType || tab.type || 'media',
      description: itemData.description || '',
      genres: Array.isArray(itemData.genres) ? itemData.genres : [],
      customGenres: Array.isArray(itemData.customGenres) ? itemData.customGenres : [],
      rating: itemData.rating || '',
      originalLanguage: itemData.originalLanguage || '',
      runtime: itemData.runtime || null,
      episodeRuntime: itemData.episodeRuntime || null,
      seasons: itemData.seasons || null,
      episodes: itemData.episodes || null,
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
      franchiseOrderMode: itemData.franchiseOrderMode === 'ordered' ? 'ordered' : 'unordered',
      franchiseEntries: Array.isArray(itemData.franchiseEntries)
        ? itemData.franchiseEntries.map(normalizeFranchiseEntry).filter(Boolean)
        : [],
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
  }

  addItem(itemData) {
    const item = this._buildItemRecord(itemData);
    this.state.items.unshift(item);
    this._save();
    return item;
  }

  addItemsBatch(itemsDataArray) {
    if (!Array.isArray(itemsDataArray) || !itemsDataArray.length) return [];
    const created = [];
    // Insert in reverse so first CSV row sits at the top
    for (let i = itemsDataArray.length - 1; i >= 0; i--) {
      const rec = this._buildItemRecord(itemsDataArray[i]);
      this.state.items.unshift(rec);
      created.push(rec);
    }
    this._save();
    return created;
  }

  updateItem(itemId, patch) {
    const idx = this.state.items.findIndex(i => i.id === itemId);
    if (idx < 0) return null;
    const next = { ...this.state.items[idx], ...patch };
    if (Array.isArray(next.cast)) {
      next.cast = next.cast.map(normalizeCastEntry).filter(Boolean);
    }
    if (Array.isArray(next.franchiseEntries)) {
      next.franchiseEntries = next.franchiseEntries.map(normalizeFranchiseEntry).filter(Boolean);
    }
    this.state.items[idx] = next;
    this._save();
    return this.state.items[idx];
  }

  reorderFranchiseEntry(itemId, entryId, direction) {
    const item = this.getItem(itemId);
    if (!item || !Array.isArray(item.franchiseEntries)) return;
    const entries = [...item.franchiseEntries];
    const idx = entries.findIndex(e => e.id === entryId);
    if (idx < 0) return;
    const target = idx + direction;
    if (target < 0 || target >= entries.length) return;
    const [moved] = entries.splice(idx, 1);
    entries.splice(target, 0, moved);
    this.updateItem(itemId, { franchiseEntries: entries });
  }

  deleteItem(itemId) {
    this.state.items = this.state.items.filter(i => i.id !== itemId);
    this._save();
  }

  // ---- Custom Genres (finished mode) ----
  addCustomGenre(label) {
    const clean = String(label || '').trim();
    if (!clean) return false;
    const list = this.state.settings.customGenres || [];
    if (list.some(g => g.toLowerCase() === clean.toLowerCase())) return false;
    this.state.settings.customGenres = [...list, clean].sort((a, b) => a.localeCompare(b));
    this._save();
    return true;
  }

  addCustomGenresBatch(labels) {
    if (!Array.isArray(labels) || !labels.length) return;
    const list = [...(this.state.settings.customGenres || [])];
    const lowerSet = new Set(list.map(g => g.toLowerCase()));
    let changed = false;
    for (const raw of labels) {
      const clean = String(raw || '').trim();
      if (clean && !lowerSet.has(clean.toLowerCase())) {
        list.push(clean);
        lowerSet.add(clean.toLowerCase());
        changed = true;
      }
    }
    if (changed) {
      this.state.settings.customGenres = list.sort((a, b) => a.localeCompare(b));
      this._save();
    }
  }

  removeCustomGenre(label) {
    const lower = String(label || '').toLowerCase();
    this.state.settings.customGenres = (this.state.settings.customGenres || []).filter(
      g => g.toLowerCase() !== lower
    );
    this._save();
  }

  resetCustomGenres() {
    this.state.settings.customGenres = [...DEFAULT_CUSTOM_GENRES];
    this._save();
  }

  // ---- Pluggable Rating System (finished mode) ----
  addRatingTier({ label, color = '#a855f7' }) {
    const clean = String(label || '').trim();
    if (!clean) return false;
    const rs = this.state.settings.ratingSystem || deepClone(DEFAULT_RATING_SYSTEM);
    const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || makeId('tier');
    if (rs.tiers.some(t => t.id === slug || t.label.toLowerCase() === clean.toLowerCase())) return false;
    const minRank = rs.tiers.reduce((m, t) => Math.min(m, t.rank ?? 1), 1);
    rs.tiers.push({ id: slug, label: clean, rank: minRank - 1, color });
    this._recomputeTierRanks(rs);
    this.state.settings.ratingSystem = rs;
    this._save();
    return true;
  }

  removeRatingTier(tierId) {
    const rs = this.state.settings.ratingSystem;
    if (!rs || rs.tiers.length <= 1) return false;
    rs.tiers = rs.tiers.filter(t => t.id !== tierId);
    this._recomputeTierRanks(rs);
    this._save();
    return true;
  }

  moveRatingTier(tierId, direction) {
    const rs = this.state.settings.ratingSystem;
    if (!rs) return;
    const sorted = [...rs.tiers].sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));
    const idx = sorted.findIndex(t => t.id === tierId);
    const target = idx + direction;
    if (idx < 0 || target < 0 || target >= sorted.length) return;
    const [moved] = sorted.splice(idx, 1);
    sorted.splice(target, 0, moved);
    rs.tiers = sorted;
    this._recomputeTierRanks(rs);
    this._save();
  }

  updateRatingSystemName(name) {
    const clean = String(name || '').trim();
    if (!clean) return;
    if (!this.state.settings.ratingSystem) {
      this.state.settings.ratingSystem = deepClone(DEFAULT_RATING_SYSTEM);
    }
    this.state.settings.ratingSystem.name = clean;
    this._save();
  }

  resetRatingSystem() {
    this.state.settings.ratingSystem = deepClone(DEFAULT_RATING_SYSTEM);
    this._save();
  }

  _recomputeTierRanks(rs) {
    const total = rs.tiers.length;
    rs.tiers.forEach((t, i) => {
      t.rank = total - i;
    });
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
