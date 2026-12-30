// ==========================================================================
// twenty4 — Main Application Controller
// ==========================================================================

import { OTT_PLATFORMS, ASPECT_RATIOS, defaultAspectRatioForItem, getRatingTiers, getRatingTier } from './config.js';
import { store } from './store.js';
import { TransitionManager } from './transitions.js';
import { runParallelSearch, enrichItemDetails, detectDirectUrl } from './search.js';
import { upgradePosterUrlToHD, buildGoogleImagesHdUrl, posterTransformStyle, bindCropDrag } from './poster.js';
import { analyzeMultipleNotionCsvFiles, retargetCsvFileInSession, matchCsvRowWithApis, buildStoreItemsFromCsvSession } from './csv_import.js';

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function initialsOf(name) {
  const parts = String(name || '?').trim().split(/\s+/);
  return ((parts[0]?.[0] || '') + (parts[1]?.[0] || '')).toUpperCase() || '?';
}

function showToast(msg) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

function formatMinutesNice(mins) {
  const m = Number(mins);
  if (!m || Number.isNaN(m) || m <= 0) return '';
  const hrs = Math.floor(m / 60);
  const rem = Math.round(m % 60);
  if (hrs > 0 && rem > 0) return `${hrs}h ${rem}m`;
  if (hrs > 0) return `${hrs}h`;
  return `${rem}m`;
}

function renderRuntimePillsHtml(item) {
  if (!item) return '';
  const pills = [];
  if (item.seasons) {
    pills.push(`${item.seasons} ${Number(item.seasons) === 1 ? 'Season' : 'Seasons'}`);
  }
  if (item.episodes) {
    pills.push(`${item.episodes} ${Number(item.episodes) === 1 ? 'Episode' : 'Episodes'}`);
  }
  if (item.episodeRuntime) {
    pills.push(`~${formatMinutesNice(item.episodeRuntime)} / ep`);
  } else if (item.runtime) {
    pills.push(formatMinutesNice(item.runtime));
  }
  if (!pills.length) return '';
  return pills.map(p => `<span class="meta-pill">${esc(p)}</span>`).join('');
}

function getCombinedGenres(item) {
  const out = [];
  const seen = new Set();
  for (const g of [...(item?.genres || []), ...(item?.customGenres || [])]) {
    const clean = String(g || '').trim();
    if (!clean) continue;
    const k = clean.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(clean);
    }
  }
  return out;
}

function renderRatingBadgeHtml(ratingId, ratingSystem, isCorner = false) {
  const tier = getRatingTier(ratingId, ratingSystem);
  if (!tier) return '';
  if (isCorner) {
    return `<span class="poster-rating-badge" style="color:${esc(tier.color || '#f4f4f6')};border-color:${esc(tier.color || '#3d3d4f')}66;">${esc(tier.label)}</span>`;
  }
  return `<span class="meta-pill" style="background:${esc(tier.color || '#e11d48')}22;border-color:${esc(tier.color || '#e11d48')};color:${esc(tier.color || '#f4f4f6')};font-weight:700;">${esc(tier.label)}</span>`;
}

function renderRatingSelectorHtml(currentRatingId, ratingSystem, scope) {
  const tiers = getRatingTiers(ratingSystem);
  return `
    <div class="chip-group">
      <button type="button" class="rating-pill ${!currentRatingId ? 'active' : ''}" style="--tier-color:#3d3d4f;" data-action="set-item-rating" data-scope="${scope}" data-rating="">Unrated</button>
      ${tiers.map(t => `
        <button
          type="button"
          class="rating-pill ${currentRatingId === t.id ? 'active' : ''}"
          style="--tier-color:${esc(t.color || '#e11d48')};"
          data-action="set-item-rating"
          data-scope="${scope}"
          data-rating="${esc(t.id)}"
        >${esc(t.label)}</button>
      `).join('')}
    </div>
  `;
}

function renderGenrePickerHtml(selectedList, autoGenres, allCustomGenres, scope) {
  const selectedSet = new Set((selectedList || []).map(g => g.toLowerCase()));
  const pool = [];
  const seen = new Set();
  for (const g of [...(autoGenres || []), ...(allCustomGenres || []), ...(selectedList || [])]) {
    const clean = String(g || '').trim();
    if (!clean) continue;
    const k = clean.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      pool.push(clean);
    }
  }
  const q = (ui.genrePickerSearch || '').trim().toLowerCase();
  const filtered = q ? pool.filter(g => g.toLowerCase().includes(q)) : pool;

  return `
    <div class="genre-picker-box">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <span style="font-size:12px;font-weight:600;color:var(--text-muted);">Select Genres (${selectedSet.size} selected)</span>
        <div style="display:flex;gap:6px;align-items:center;">
          <input id="genre-picker-filter-${scope}" class="input" style="padding:4px 8px;font-size:12px;width:150px;" placeholder="Filter or add genre..." value="${esc(ui.genrePickerSearch)}" data-genre-filter-scope="${scope}" />
          <button type="button" class="btn btn-sm" style="padding:4px 9px;font-size:11.5px;" data-action="quick-add-genre" data-scope="${scope}">+ Add</button>
        </div>
      </div>
      <div class="genre-cards-wrap">
        ${filtered.map(g => {
          const isSel = selectedSet.has(g.toLowerCase());
          return `
            <button
              type="button"
              class="genre-card-chip ${isSel ? 'selected' : ''}"
              data-action="toggle-item-genre"
              data-scope="${scope}"
              data-genre="${esc(g)}"
            >${isSel ? '✓ ' : ''}${esc(g)}</button>
          `;
        }).join('') || `<span style="font-size:12px;color:var(--text-dim);">No matching genre cards. Click "+ Add" to create it.</span>`}
      </div>
    </div>
  `;
}

// ==========================================================================
// Runtime UI State
// ==========================================================================
const ui = {
  route: 'landing',
  listMode: 'finish', // 'finish' (watchlist) | 'finished' (watched list)
  activeTabId: null,
  activeSubTabId: 'all',
  activeRatingFilter: 'all',
  activeGenreFilter: 'all',
  genrePickerSearch: '',
  csvTargetMode: 'finished',
  csvFranchiseName: '',
  csvSession: null,
  csvMatching: false,
  csvProgress: { done: 0, total: 0 },
  csvAbort: null,
  bulkRefreshing: false,
  bulkRefreshProgress: { done: 0, total: 0, currentTitle: '' },
  bulkRefreshStop: false,
  searchQuery: '',
  searchFilter: 'all',
  searchTabFilter: 'all',
  searchResults: [],
  searchStats: [],
  searchLoading: false,
  searchAbort: null,
  searchDebounce: null,
  quickBuffer: '',
  quickMatchedTabId: null,
  quickTimer: null,
  modal: null, // null | 'editor' | 'detail' | 'settings' | 'confirm'
  settingsSection: 'versions',
  editorDraft: null,
  editorEditingId: null,
  editorEditingEntryId: null,
  editorTransferringToFinished: false,
  editorEnriching: false,
  activeCastPerson: null, // { name, photo }
  castBackRoute: 'landing',
  detailItemId: null,
  detailEntryId: null,       // non-null when viewing a specific movie/show inside a Franchise
  detailEditMode: false,     // toggled by footer "Edit Details" button
  detailRefreshing: false,
  editingDescTarget: null,   // null | 'detail' | 'editor'
  editingCastTarget: null,   // null | { scope: 'detail'|'editor', index: number }
  franchiseSearchQuery: '',
  franchiseSearchResults: [],
  franchiseSearchLoading: false,
  confirmPayload: null,
  cropCleanup: null
};

const stageEl = document.getElementById('view-stage');
const modalRoot = document.getElementById('modal-root');
const quickIndicator = document.getElementById('quick-jump-indicator');
const transitions = new TransitionManager(stageEl);

// ==========================================================================
// Theme & Settings Application
// ==========================================================================
function applyVisualSettings() {
  const { settings } = store.getState();
  document.body.dataset.uiVersion = settings.uiVersion || 'v1';
  transitions.applyPreset(settings.transitionPreset || 'fade-slide');
  const sizeMap = { small: '132px', medium: '164px', large: '205px' };
  document.documentElement.style.setProperty('--card-min-w', sizeMap[settings.cardSize] || '164px');
}

// ==========================================================================
// Navigation (Landing <-> Tab and Tab <-> Tab with Transitions)
// ==========================================================================
function navigateToLanding() {
  if (ui.route === 'landing') return;
  ui.route = 'landing';
  ui.activeTabId = null;
  clearQuickJump();
  transitions.navigate('back', renderStage);
}

function navigateToTab(tabId) {
  const { tabs } = store.getState();
  const targetIdx = tabs.findIndex(t => t.id === tabId);
  if (targetIdx < 0) return;

  let dir = 'forward';
  if (ui.route === 'tab' && ui.activeTabId) {
    const curIdx = tabs.findIndex(t => t.id === ui.activeTabId);
    if (curIdx === targetIdx) return;
    dir = targetIdx > curIdx ? 'right' : 'left';
  }

  ui.route = 'tab';
  ui.activeTabId = tabId;
  ui.activeSubTabId = 'all';
  ui.activeRatingFilter = 'all';
  ui.activeGenreFilter = 'all';
  clearQuickJump();
  transitions.navigate(dir, renderStage);
}

// ==========================================================================
// Render Main View Stage
// ==========================================================================
function navigateToCastPage(name, photo = '') {
  if (!name) return;
  if (ui.route !== 'cast') ui.castBackRoute = ui.route;
  ui.activeCastPerson = { name: String(name).trim(), photo: String(photo || '').trim() };
  closeModal();
  ui.route = 'cast';
  clearQuickJump();
  transitions.navigate('forward', renderStage);
}

function navigateBackFromCast() {
  ui.activeCastPerson = null;
  if (ui.castBackRoute === 'tab' && ui.activeTabId) {
    ui.route = 'tab';
  } else {
    ui.route = 'landing';
  }
  transitions.navigate('back', renderStage);
}

function renderStage() {
  if (ui.route === 'landing') renderLanding();
  else if (ui.route === 'cast') renderCastPage();
  else renderTabView();
}

function renderCastPage() {
  const person = ui.activeCastPerson;
  if (!person) {
    navigateToLanding();
    return;
  }
  const { items, settings } = store.getState();
  const targetName = person.name.toLowerCase();

  const matches = [];
  let bestPhoto = person.photo || '';

  for (const item of items) {
    const mode = item.listMode === 'finished' ? 'finished' : 'finish';
    const directHit = (item.cast || []).find(c => String(c.name || '').trim().toLowerCase() === targetName);
    if (directHit) {
      if (!bestPhoto && directHit.photo) bestPhoto = directHit.photo;
      matches.push({
        itemId: item.id,
        entryId: null,
        title: item.title,
        year: item.year || '',
        posterUrl: item.posterUrl || '',
        aspectRatio: item.aspectRatio || defaultAspectRatioForItem(item),
        posterCrop: item.posterCrop,
        hdSharpen: item.hdSharpen,
        themeGrade: item.themeGrade,
        rating: item.rating || '',
        role: directHit.role || '',
        listMode: mode,
        franchiseName: ''
      });
    }
    if (Array.isArray(item.franchiseEntries) && item.franchiseEntries.length) {
      for (const en of item.franchiseEntries) {
        const childHit = (en.cast || []).find(c => String(c.name || '').trim().toLowerCase() === targetName);
        if (childHit) {
          if (!bestPhoto && childHit.photo) bestPhoto = childHit.photo;
          matches.push({
            itemId: item.id,
            entryId: en.id,
            title: en.title,
            year: en.year || '',
            posterUrl: en.posterUrl || '',
            aspectRatio: en.aspectRatio || '2/3',
            posterCrop: en.posterCrop,
            hdSharpen: item.hdSharpen,
            themeGrade: item.themeGrade,
            rating: en.rating || '',
            role: childHit.role || '',
            listMode: mode,
            franchiseName: item.title
          });
        }
      }
    }
  }

  const finishedMatches = matches.filter(m => m.listMode === 'finished');
  const finishMatches = matches.filter(m => m.listMode === 'finish');

  const renderCastCards = (list, isFinishedGroup) => `
    <div class="poster-grid">
      ${list.map(m => `
        <article
          class="poster-card"
          data-action="open-cast-match"
          data-item-id="${esc(m.itemId)}"
          data-entry-id="${esc(m.entryId || '')}"
        >
          <div class="poster-frame" style="aspect-ratio:${esc(m.aspectRatio)};">
            ${isFinishedGroup && m.rating ? renderRatingBadgeHtml(m.rating, settings.ratingSystem, true) : ''}
            ${m.posterUrl
              ? `<img
                  class="poster-img ${m.hdSharpen ? 'hd-sharpen' : ''} ${m.themeGrade ? 'theme-grade' : ''}"
                  src="${esc(m.posterUrl)}"
                  alt="${esc(m.title)}"
                  style="${posterTransformStyle(m.posterCrop)}"
                  loading="lazy"
                />`
              : `<div class="poster-fallback">${esc(m.title)}</div>`
            }
            ${m.franchiseName ? `<span class="poster-sub-badge">${esc(m.franchiseName)}</span>` : (m.role ? `<span class="poster-sub-badge">as ${esc(m.role)}</span>` : '')}
          </div>
          <div class="poster-card-title" title="${esc(m.title)}">${esc(m.title)}</div>
        </article>
      `).join('')}
    </div>
  `;

  stageEl.innerHTML = `
    <section class="view-section" data-view="cast">
      <nav class="tab-navbar">
        <div style="display:flex;align-items:center;gap:8px;">
          <button class="btn btn-sm" data-action="back-from-cast">← Back</button>
          <button class="btn btn-sm" data-action="go-home">Home</button>
        </div>
        <div class="tab-nav-right">
          <button class="btn btn-sm" data-action="open-settings">⚙ Settings</button>
        </div>
      </nav>

      <header class="cast-page-header">
        ${bestPhoto
          ? `<img class="cast-page-avatar" src="${esc(bestPhoto)}" alt="${esc(person.name)}" />`
          : `<div class="cast-page-avatar-fallback">${esc(initialsOf(person.name))}</div>`
        }
        <div>
          <h1 class="tab-heading" style="margin:0 0 4px;">${esc(person.name)}</h1>
          <div style="font-size:13px;color:var(--text-muted);">
            ${matches.length} ${matches.length === 1 ? 'title' : 'titles'} in your library
            (${finishedMatches.length} in <strong>finished</strong> · ${finishMatches.length} in <strong>finish</strong>)
          </div>
        </div>
      </header>

      ${matches.length === 0 ? `
        <div class="empty-state">No saved titles found for <strong>${esc(person.name)}</strong>.</div>
      ` : `
        ${finishedMatches.length > 0 ? `
          <div class="cast-group-section">
            <h2 class="cast-group-heading">
              <span>finished</span>
              <span class="count-badge">${finishedMatches.length}</span>
            </h2>
            ${renderCastCards(finishedMatches, true)}
          </div>
        ` : ''}

        ${finishMatches.length > 0 ? `
          <div class="cast-group-section">
            <h2 class="cast-group-heading">
              <span>finish (Watchlist)</span>
              <span class="count-badge">${finishMatches.length}</span>
            </h2>
            ${renderCastCards(finishMatches, false)}
          </div>
        ` : ''}
      `}
    </section>
  `;
}

function renderLanding() {
  const { tabs, items } = store.getState();
  const isFinished = ui.listMode === 'finished';

  stageEl.innerHTML = `
    <section class="view-section" data-view="landing" data-list-mode="${ui.listMode}">
      <header class="landing-topbar" style="justify-content:flex-end;">
        <button class="btn" data-action="open-settings">⚙ Settings</button>
      </header>

      <div class="landing-center">
        <h1 class="wordmark">twenty4</h1>

        <div class="search-shell">
          <div class="search-bar-box">
            <input
              id="universal-search-input"
              class="search-input"
              type="text"
              autocomplete="off"
              placeholder="${isFinished ? 'Search watched movies, shows, anime, franchises to log in finished...' : 'Search movies, shows, docs, books, comics, music — or paste a YouTube / web link...'}"
              value="${esc(ui.searchQuery)}"
            />
            ${ui.searchQuery ? `<button class="btn btn-sm" data-action="clear-search">Clear</button>` : ''}
            <button class="btn btn-primary btn-sm" data-action="trigger-search">Search</button>
          </div>

          <div id="search-results-mount">
            ${renderSearchResultsHtml()}
          </div>
        </div>

        <div class="mode-switch-wrap">
          <button
            type="button"
            class="mode-switch-btn"
            role="switch"
            aria-checked="${isFinished ? 'true' : 'false'}"
            data-action="toggle-list-mode"
            title="Switch between finish (watchlist) and finished (watched list)"
          >
            <span class="mode-switch-track">
              <span class="mode-switch-knob"></span>
            </span>
            <span class="mode-switch-label"><span class="mode-switch-root">finish</span><span class="mode-switch-ed">ed</span></span>
          </button>
        </div>

        <div class="landing-tabs-section" style="margin-top:16px;">
          <div class="landing-tabs-row">
            ${tabs.map(tab => {
              const count = items.filter(i => i.tabId === tab.id && (i.listMode || 'finish') === ui.listMode).length;
              const isQuick = ui.quickMatchedTabId === tab.id;
              return `
                <button
                  class="tab-pill ${isQuick ? 'quick-selected' : ''}"
                  data-action="open-tab"
                  data-tab-id="${esc(tab.id)}"
                >
                  <span>${esc(tab.name)}</span>
                  <span class="tab-pill-count">${count}</span>
                </button>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    </section>
  `;

  bindSearchInput();
}

function getSearchResultBucket(r) {
  const st = r.subtype || '';
  if (st === 'movie' || st === 'documentary') return 'movie';
  if (st === 'tv') return 'tv';
  if (st === 'anime') return 'anime';
  if (st === 'franchise' || r.mediaType === 'franchise') return 'franchise';
  if (st === 'book' || st === 'comic' || r.mediaType === 'book' || r.mediaType === 'comic') return 'book';
  if (r.suggestedTabId === 'movies' || r.suggestedTabId === 'documentaries') return 'movie';
  if (r.suggestedTabId === 'shows') return 'tv';
  if (r.suggestedTabId === 'anime') return 'anime';
  return 'other';
}

function normLibraryTitle(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]/g, '');
}

function recordBucket(rec) {
  if (!rec) return 'other';
  if (rec.subtype) return getSearchResultBucket(rec);
  if (rec.mediaType === 'franchise' || rec.tabId === 'franchise') return 'franchise';
  if (rec.mediaType === 'book' || rec.tabId === 'books') return 'book';
  if (rec.mediaType === 'comic' || rec.tabId === 'comics') return 'book';
  if (rec.tabId === 'anime' || /anime/i.test(rec.category || '')) return 'anime';
  if (rec.tabId === 'shows' || /show|series|tv/i.test(rec.entryType || rec.category || '')) return 'tv';
  if (rec.tabId === 'movies' || rec.tabId === 'documentaries' || /movie|film|doc/i.test(rec.entryType || rec.category || '')) return 'movie';
  return 'other';
}

function isSameTitleRecord(candidate, existing) {
  // 1. Authoritative external ID match
  if (candidate.tmdbId && existing.tmdbId && Number(candidate.tmdbId) === Number(existing.tmdbId)) {
    if (!candidate.tmdbType || !existing.tmdbType || candidate.tmdbType === existing.tmdbType) return true;
  }
  if (candidate.tmdbCollectionId && existing.tmdbCollectionId && Number(candidate.tmdbCollectionId) === Number(existing.tmdbCollectionId)) {
    return true;
  }
  if (candidate.imdbId && existing.imdbId && String(candidate.imdbId) === String(existing.imdbId)) {
    return true;
  }
  if (candidate.tvmazeId && existing.tvmazeId && Number(candidate.tvmazeId) === Number(existing.tvmazeId)) {
    return true;
  }

  // 2. Normalized title + year + media bucket match
  const cTitle = normLibraryTitle(candidate.title);
  const eTitle = normLibraryTitle(existing.title);
  if (!cTitle || cTitle !== eTitle) return false;

  const cYear = String(candidate.year || '').match(/\d{4}/)?.[0] || '';
  const eYear = String(existing.year || '').match(/\d{4}/)?.[0] || '';
  if (cYear && eYear && cYear !== eYear) return false;

  const cBucket = recordBucket(candidate);
  const eBucket = recordBucket(existing);
  if (cBucket !== 'other' && eBucket !== 'other' && cBucket !== eBucket) {
    // Allow movie <-> anime or tv <-> anime overlap when title & year match
    const bothVisual = (cBucket === 'movie' || cBucket === 'tv' || cBucket === 'anime') &&
      (eBucket === 'movie' || eBucket === 'tv' || eBucket === 'anime');
    if (!(bothVisual && cYear && eYear && cYear === eYear)) return false;
  }
  return true;
}

function findExistingLibraryMatch(candidate) {
  if (!candidate) return null;
  const { items } = store.getState();
  for (const item of items) {
    if (isSameTitleRecord(candidate, item)) {
      return { item, entry: null, listMode: item.listMode || 'finish', inFranchise: false };
    }
    if (Array.isArray(item.franchiseEntries) && item.franchiseEntries.length > 0) {
      for (const entry of item.franchiseEntries) {
        if (isSameTitleRecord(candidate, entry)) {
          return { item, entry, listMode: item.listMode || 'finish', inFranchise: true };
        }
      }
    }
  }
  return null;
}

function renderSearchResultsHtml() {
  const q = ui.searchQuery.trim();
  if (!q) return '';

  const indexed = ui.searchResults.map((r, idx) => ({ r, idx, bucket: getSearchResultBucket(r) }));
  const counts = { all: indexed.length, movie: 0, tv: 0, anime: 0, franchise: 0, book: 0, other: 0 };
  indexed.forEach(entry => { counts[entry.bucket] = (counts[entry.bucket] || 0) + 1; });

  const activeFilter = (ui.searchTabFilter !== 'all' && counts[ui.searchTabFilter] > 0)
    ? ui.searchTabFilter
    : 'all';

  const visible = activeFilter === 'all'
    ? indexed
    : indexed.filter(entry => entry.bucket === activeFilter);

  const chipDefs = [
    { id: 'all', label: 'All' },
    { id: 'movie', label: 'Movies' },
    { id: 'tv', label: 'Shows' },
    { id: 'anime', label: 'Anime' },
    { id: 'franchise', label: 'Franchise' },
    { id: 'book', label: 'Books' },
    { id: 'other', label: 'Other' }
  ].filter(def => def.id === 'all' || counts[def.id] > 0);

  const filterBarHtml = indexed.length > 1 && chipDefs.length > 2
    ? `<div class="search-filter-bar">${chipDefs.map(def => `
        <button class="search-filter-chip ${activeFilter === def.id ? 'active' : ''}" data-action="set-search-tab-filter" data-search-bucket="${def.id}">
          ${def.label} (${counts[def.id]})
        </button>`).join('')}</div>`
    : '';

  const rows = visible.map(({ r, idx }) => {
    const ratingChip = (r.voteAverage >= 1 && (r.voteCount >= 10 || r.sourceProvider === 'TVMaze'))
      ? `<span class="search-rating-pill">· ★ ${Number(r.voteAverage).toFixed(1)}</span>`
      : '';
    return `
    <div class="search-result-item">
      ${r.posterUrl
        ? `<img class="search-thumb ${r.isYouTube ? 'thumb-wide' : ''}" src="${esc(r.posterUrl)}" alt="" loading="lazy" />`
        : `<div class="search-thumb-placeholder">${esc((r.subtype || r.mediaType || 'web').slice(0, 5))}</div>`
      }
      <div class="search-info">
        <div class="search-title">${esc(r.title)} ${r.year ? `<span style="color:var(--text-dim);font-weight:400;">(${esc(r.year)})</span>` : ''}</div>
        <div class="search-sub">
          <span class="source-tag">${esc(r.sourceProvider)}</span>
          <span>${esc(r.category)}</span>
          ${r.author ? `<span>· ${esc(r.author)}</span>` : ''}
          ${r.originalLanguage ? `<span>· ${esc(r.originalLanguage)}</span>` : ''}
          ${ratingChip}
        </div>
      </div>
      <div class="search-actions">
        ${(() => {
          const match = findExistingLibraryMatch(r);
          if (!match) {
            return `<button class="btn btn-primary btn-sm" data-action="pick-search-result" data-result-idx="${idx}">+ Add</button>`;
          }
          const where = match.inFranchise
            ? `${match.item.title}`
            : match.listMode;
          const label = match.inFranchise ? '✓ Already Added' : `✓ Added (${match.listMode})`;
          return `<button class="btn btn-sm btn-added" data-action="open-existing-from-search" data-item-id="${esc(match.item.id)}" ${match.entry ? `data-entry-id="${esc(match.entry.id)}"` : ''} title="Already in ${esc(where)} — click to view">${esc(label)}</button>`;
        })()}
      </div>
    </div>`;
  }).join('');

  return `
    <div class="search-results-panel">
      ${filterBarHtml}
      ${ui.searchLoading && ui.searchResults.length === 0
        ? `<div style="padding:20px;text-align:center;color:var(--text-muted);font-size:13.5px;">Querying engines in parallel...</div>`
        : rows || `<div style="padding:18px;text-align:center;color:var(--text-muted);font-size:13.5px;">No direct matches yet. You can add manually or paste any link.</div>`
      }
      <div class="search-footer-fallback">
        <span>Not seeing the exact item?</span>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <a class="btn btn-sm" href="https://www.google.com/search?q=${encodeURIComponent(q)}" target="_blank" rel="noopener noreferrer">Google Search ↗</a>
          <button class="btn btn-sm" data-action="add-manual-from-query">+ Add "${esc(q.slice(0, 26))}"</button>
        </div>
      </div>
    </div>
  `;
}

function bindSearchInput() {
  const input = document.getElementById('universal-search-input');
  if (!input) return;

  input.addEventListener('input', (e) => {
    ui.searchQuery = e.target.value;
    scheduleSearch();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      executeSearchNow();
    } else if (e.key === 'Escape') {
      input.blur();
    }
  });
}

function scheduleSearch() {
  clearTimeout(ui.searchDebounce);
  const q = ui.searchQuery.trim();
  if (!q) {
    ui.searchResults = [];
    ui.searchStats = [];
    ui.searchLoading = false;
    updateSearchPanelsOnly();
    return;
  }
  const delay = detectDirectUrl(q) ? 60 : 260;
  ui.searchDebounce = setTimeout(() => executeSearchNow(), delay);
}

async function executeSearchNow() {
  const q = ui.searchQuery.trim();
  if (!q) return;

  if (ui.searchAbort) ui.searchAbort.abort();
  ui.searchAbort = new AbortController();
  ui.searchTabFilter = 'all';
  ui.searchLoading = true;
  updateSearchPanelsOnly();

  const { settings } = store.getState();
  try {
    const { results, stats } = await runParallelSearch(q, {
      filter: ui.searchFilter,
      apis: settings.apis,
      region: settings.region,
      signal: ui.searchAbort.signal
    });
    ui.searchResults = results;
    ui.searchStats = stats;
  } catch (err) {
    if (err.name === 'AbortError') return;
  } finally {
    ui.searchLoading = false;
    updateSearchPanelsOnly();
  }
}

function updateSearchPanelsOnly() {
  const resultsEl = document.getElementById('search-results-mount');
  if (resultsEl) resultsEl.innerHTML = renderSearchResultsHtml();
}

// ==========================================================================
// Render Tab View
// ==========================================================================
function renderTabView() {
  const { tabs, settings } = store.getState();
  const tab = store.getTab(ui.activeTabId) || tabs[0];
  if (!tab) {
    navigateToLanding();
    return;
  }
  ui.activeTabId = tab.id;
  const isFinished = ui.listMode === 'finished';

  const activeSubId = tab.hasSubTabs && ui.activeSubTabId !== 'all' ? ui.activeSubTabId : null;
  const baseTabItems = store.getItemsForTab(tab.id, activeSubId, ui.listMode);
  const totalInTab = store.getItemsForTab(tab.id, null, ui.listMode).length;

  let tabItems = [...baseTabItems];
  const tiers = getRatingTiers(settings.ratingSystem);

  if (isFinished) {
    if (ui.activeRatingFilter !== 'all') {
      tabItems = tabItems.filter(it => (it.rating || '') === ui.activeRatingFilter);
    }
    if (ui.activeGenreFilter !== 'all') {
      const targetG = ui.activeGenreFilter.toLowerCase();
      tabItems = tabItems.filter(it => getCombinedGenres(it).some(g => g.toLowerCase() === targetG));
    }
    const rankMap = Object.fromEntries(tiers.map(t => [t.id, t.rank ?? 0]));
    tabItems.sort((a, b) => (rankMap[b.rating] || 0) - (rankMap[a.rating] || 0));
  }

  const presentGenres = isFinished
    ? [...new Set(baseTabItems.flatMap(it => getCombinedGenres(it)))].sort((a, b) => a.localeCompare(b))
    : [];

  stageEl.innerHTML = `
    <section class="view-section" data-view="tab" data-tab-id="${esc(tab.id)}" data-tab-type="${esc(tab.type)}" data-list-mode="${ui.listMode}">
      <nav class="tab-navbar">
        <div style="display:flex;align-items:center;gap:8px;">
          <button class="btn btn-sm" data-action="go-home">← Home</button>
          <button class="nav-mode-pill ${isFinished ? 'is-finished' : ''}" data-action="toggle-list-mode" title="Click to switch between finish & finished">
            <span class="nav-mode-dot"></span>
            <span>${isFinished ? 'finished' : 'finish'}</span>
          </button>
        </div>
        <div class="tab-nav-pills">
          ${tabs.map(t => `
            <button
              class="tab-pill ${t.id === tab.id ? 'active' : ''} ${ui.quickMatchedTabId === t.id ? 'quick-selected' : ''}"
              data-action="open-tab"
              data-tab-id="${esc(t.id)}"
            >${esc(t.name)}</button>
          `).join('')}
        </div>
        <div class="tab-nav-right">
          <button class="btn btn-sm" data-action="open-settings" data-section="tabs">+ New Tab</button>
          <button class="btn btn-sm" data-action="open-settings">⚙ Settings</button>
        </div>
      </nav>

      <header class="tab-header">
        <div class="tab-title-wrap">
          <h1 class="tab-heading">${esc(tab.name)}</h1>
          <span class="count-badge">${tabItems.length}${tabItems.length !== totalInTab ? ` / ${totalInTab}` : ''}</span>
        </div>
        <button class="btn btn-primary btn-sm" data-action="add-item-in-tab">+ Add Item</button>
      </header>

      ${tab.hasSubTabs ? renderSubTabsBar(tab) : ''}

      ${isFinished && baseTabItems.length > 0 && tab.type !== 'text' ? `
        <div class="finished-filter-bar">
          <div class="chip-group">
            <button class="rating-pill ${ui.activeRatingFilter === 'all' ? 'active' : ''}" style="--tier-color:#3d3d4f;" data-action="filter-tab-rating" data-rating="all">All (${baseTabItems.length})</button>
            ${tiers.map(t => {
              const cnt = baseTabItems.filter(it => it.rating === t.id).length;
              return `
                <button
                  class="rating-pill ${ui.activeRatingFilter === t.id ? 'active' : ''}"
                  style="--tier-color:${esc(t.color || '#e11d48')};"
                  data-action="filter-tab-rating"
                  data-rating="${esc(t.id)}"
                >${esc(t.label)} (${cnt})</button>
              `;
            }).join('')}
          </div>
          ${presentGenres.length > 0 ? `
            <select id="finished-genre-filter" class="select" style="width:auto;min-width:165px;padding:5px 10px;font-size:12.5px;">
              <option value="all" ${ui.activeGenreFilter === 'all' ? 'selected' : ''}>All Genres</option>
              ${presentGenres.map(g => `<option value="${esc(g)}" ${ui.activeGenreFilter.toLowerCase() === g.toLowerCase() ? 'selected' : ''}>${esc(g)}</option>`).join('')}
            </select>
          ` : ''}
        </div>
      ` : ''}

      ${tabItems.length === 0
        ? `<div class="empty-state">
            <p style="margin:0 0 12px;">Nothing in <strong>${esc(tab.name)}</strong> (${isFinished ? 'finished' : 'finish'}) yet.</p>
            <button class="btn btn-primary btn-sm" data-action="go-home">Search &amp; Add from Home</button>
            <button class="btn btn-sm" data-action="add-item-in-tab" style="margin-left:8px;">+ Add Link / Item</button>
            ${isFinished ? `<button class="btn btn-sm" data-action="open-settings" data-section="csv" style="margin-left:8px;">Import Notion CSV</button>` : ''}
          </div>`
        : (tab.type === 'text' ? renderTextBlocksGrid(tabItems, tab) : renderPosterGrid(tabItems))
      }
    </section>
  `;

  document.getElementById('finished-genre-filter')?.addEventListener('change', (e) => {
    ui.activeGenreFilter = e.target.value;
    renderTabView();
  });
}

function renderSubTabsBar(tab) {
  return `
    <div class="subtabs-bar">
      <div class="subtab-pill-wrap ${ui.activeSubTabId === 'all' ? 'active' : ''}">
        <button class="subtab-pill" data-action="select-subtab" data-subtab-id="all">All</button>
      </div>
      ${tab.subTabs.map(st => `
        <div class="subtab-pill-wrap ${ui.activeSubTabId === st.id ? 'active' : ''}">
          <button class="subtab-pill" data-action="select-subtab" data-subtab-id="${esc(st.id)}">
            <span>${esc(st.name)}</span>
          </button>
          ${tab.subTabs.length > 1 ? `
            <button
              class="subtab-del-btn"
              title="Delete sub-tab"
              data-action="delete-subtab-by-id"
              data-tab-id="${esc(tab.id)}"
              data-subtab-id="${esc(st.id)}"
            >✕</button>
          ` : ''}
        </div>
      `).join('')}
      <button class="btn btn-sm" data-action="create-subtab-inline">+ New Sub-Tab</button>
      ${ui.activeSubTabId !== 'all' ? `
        <button class="btn btn-sm" data-action="rename-active-subtab">Rename</button>
      ` : ''}
    </div>
  `;
}

function renderPosterGrid(items) {
  const { settings } = store.getState();
  return `
    <div class="poster-grid">
      ${items.map(item => {
        const ratio = item.aspectRatio || defaultAspectRatioForItem(item);
        const isFinishedItem = (item.listMode || 'finish') === 'finished';
        return `
          <article class="poster-card poster-only-card" data-action="open-detail" data-item-id="${esc(item.id)}" title="${esc(item.title)}">
            <div class="poster-frame" style="aspect-ratio:${esc(ratio)};">
              ${isFinishedItem && item.rating ? renderRatingBadgeHtml(item.rating, settings.ratingSystem, true) : ''}
              ${item.posterUrl
                ? `<img
                    class="poster-img ${item.hdSharpen ? 'hd-sharpen' : ''} ${item.themeGrade ? 'theme-grade' : ''}"
                    src="${esc(item.posterUrl)}"
                    alt="${esc(item.title)}"
                    style="${posterTransformStyle(item.posterCrop)}"
                    loading="lazy"
                  />
                  <div class="poster-hover-overlay">
                    <div class="poster-hover-title">${esc(item.title)}</div>
                    ${item.year ? `<div class="poster-hover-year">${esc(item.year)}</div>` : ''}
                  </div>`
                : `<div class="poster-fallback">${esc(item.title)}</div>`
              }
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;
}

function renderTextBlocksGrid(items, tab) {
  const subNameMap = Object.fromEntries((tab.subTabs || []).map(s => [s.id, s.name]));
  return `
    <div class="text-grid">
      ${items.map(item => `
        <article class="text-block-card" data-item-id="${esc(item.id)}">
          <div class="text-block-title">${esc(item.title)}</div>
          <div class="text-block-meta">
            ${item.subTabId && subNameMap[item.subTabId] ? `<span class="source-tag">${esc(subNameMap[item.subTabId])}</span>` : ''}
            ${item.isPlaylist ? `<span class="source-tag">YouTube Playlist</span>` : item.isYouTube ? `<span class="source-tag">YouTube</span>` : ''}
            ${item.sourceProvider && !item.isYouTube ? `<span class="source-tag">${esc(item.sourceProvider)}</span>` : ''}
          </div>
          <div class="text-block-actions">
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              ${item.sourceUrl
                ? `<a class="btn btn-primary btn-sm" href="${esc(item.sourceUrl)}" target="_blank" rel="noopener noreferrer">${item.isPlaylist ? 'Open Playlist ↗' : 'Open Link ↗'}</a>`
                : `<a class="btn btn-sm" href="https://www.youtube.com/results?search_query=${encodeURIComponent(item.title)}" target="_blank" rel="noopener noreferrer">Search YouTube ↗</a>`
              }
              <button class="btn btn-sm" data-action="edit-item" data-item-id="${esc(item.id)}">Move / Edit</button>
            </div>
            <button class="btn btn-danger btn-sm" data-action="confirm-delete-item" data-item-id="${esc(item.id)}">Remove</button>
          </div>
        </article>
      `).join('')}
    </div>
  `;
}

// ==========================================================================
// Expanded Item Detail Modal (with Cast Photos & Auto-Extracted Metadata)
// ==========================================================================
function openDetailModal(itemId) {
  const item = store.getItem(itemId);
  if (!item) return;
  ui.modal = 'detail';
  ui.detailItemId = itemId;
  ui.detailEntryId = null;
  ui.detailEditMode = false;
  ui.editingDescTarget = null;
  ui.editingCastTarget = null;
  ui.franchiseSearchQuery = '';
  ui.franchiseSearchResults = [];
  ui.detailRefreshing = false;
  renderModal();
}

function getActiveDetailRecord() {
  const parent = store.getItem(ui.detailItemId);
  if (!parent) return null;
  if (ui.detailEntryId) {
    const entry = (parent.franchiseEntries || []).find(e => e.id === ui.detailEntryId);
    return entry ? { record: entry, parent, isChildEntry: true } : { record: parent, parent, isChildEntry: false };
  }
  return { record: parent, parent, isChildEntry: false };
}

function updateActiveDetailRecord(patch) {
  const ctx = getActiveDetailRecord();
  if (!ctx) return;
  if (ctx.isChildEntry) {
    const nextEntries = (ctx.parent.franchiseEntries || []).map(e =>
      e.id === ctx.record.id ? { ...e, ...patch } : e
    );
    store.updateItem(ctx.parent.id, { franchiseEntries: nextEntries });
  } else {
    store.updateItem(ctx.parent.id, patch);
  }
}

function renderCastListHtml(castList, scope = 'detail', showControls = false) {
  if (!castList || castList.length === 0) {
    return `<span style="color:var(--text-dim);font-size:12.5px;">No cast listed. Extracted automatically from web/API (or use Refresh).</span>`;
  }
  return castList.map((c, idx) => {
    const name = typeof c === 'string' ? c : c.name;
    const role = typeof c === 'string' ? '' : c.role;
    const photo = typeof c === 'string' ? '' : c.photo;
    const isEditing = showControls && ui.editingCastTarget && ui.editingCastTarget.scope === scope && ui.editingCastTarget.index === idx;

    if (isEditing) {
      return `
        <div style="display:flex;flex-direction:column;gap:6px;padding:8px;border:1px solid var(--border-strong);border-radius:8px;background:var(--surface);">
          <div class="field-row" style="gap:6px;">
            <input id="inline-cast-name" class="input" style="padding:6px 8px;font-size:12.5px;" placeholder="Actor name" value="${esc(name)}" />
            <input id="inline-cast-role" class="input" style="padding:6px 8px;font-size:12.5px;" placeholder="Role (optional)" value="${esc(role)}" />
          </div>
          <input id="inline-cast-photo" class="input" style="padding:6px 8px;font-size:12px;" placeholder="Photo URL (optional)" value="${esc(photo)}" />
          <div style="display:flex;gap:6px;justify-content:flex-end;">
            <button type="button" class="btn btn-sm" data-action="cancel-cast-edit">Cancel</button>
            <button type="button" class="btn btn-primary btn-sm" data-action="save-cast-edit" data-scope="${scope}" data-idx="${idx}">Save</button>
          </div>
        </div>
      `;
    }

    const clickable = scope === 'detail' && !showControls;
    return `
      <div class="cast-item ${clickable ? 'is-clickable' : ''}" ${clickable ? `data-action="open-cast-page" data-cast-name="${esc(name)}" data-cast-photo="${esc(photo)}" title="View all your saved titles with ${esc(name)}"` : ''}>
        ${photo
          ? `<img class="cast-avatar" src="${esc(photo)}" alt="${esc(name)}" loading="lazy" />`
          : `<span class="cast-avatar-fallback">${esc(initialsOf(name))}</span>`
        }
        <div class="cast-text">
          <span class="cast-name">${esc(name)}</span>
          ${role ? `<span class="cast-role">${esc(role)}</span>` : ''}
        </div>
        ${showControls ? `
          <div class="cast-item-actions">
            <button type="button" class="meta-mini-btn" data-action="start-cast-edit" data-scope="${scope}" data-idx="${idx}" title="Edit cast member">Edit</button>
            <button type="button" class="meta-mini-btn danger" data-action="remove-cast-member" data-scope="${scope}" data-idx="${idx}" title="Remove cast member">✕</button>
          </div>
        ` : ''}
      </div>
    `;
  }).join('');
}

function renderDescriptionBlockHtml(desc, scope) {
  if (ui.editingDescTarget === scope) {
    return `
      <div style="display:flex;flex-direction:column;gap:8px;">
        <textarea id="inline-desc-input" class="textarea" style="min-height:84px;font-size:13.5px;">${esc(desc || '')}</textarea>
        <div style="display:flex;gap:6px;justify-content:flex-end;">
          <button type="button" class="btn btn-sm" data-action="cancel-desc-edit">Cancel</button>
          <button type="button" class="btn btn-primary btn-sm" data-action="save-desc-edit" data-scope="${scope}">Save Description</button>
        </div>
      </div>
    `;
  }
  return `<p class="detail-desc" style="${scope === 'editor' ? 'font-size:13px;margin-bottom:10px;' : ''}">${esc(desc || 'No description.')}</p>`;
}

function renderOttIconsHtml(ottIds) {
  const ottObjects = (ottIds || [])
    .map(id => OTT_PLATFORMS.find(p => p.id === id))
    .filter(Boolean);

  if (ottObjects.length === 0) {
    return `<span style="font-size:12.5px;color:var(--text-dim);">Not detected yet (add a free TMDB key in Settings → APIs for full OTT lookup)</span>`;
  }
  return ottObjects.map(o => `
    <span class="ott-badge" title="${esc(o.name)}" style="color:${o.color};background:${o.bg};border-color:${o.color}55;">
      ${esc(o.short)}
    </span>
  `).join('');
}

function renderFranchiseModalHtml(franchise) {
  const { settings } = store.getState();
  const entries = franchise.franchiseEntries || [];
  const ratio = franchise.aspectRatio || '2/3';
  const editOn = ui.detailEditMode;
  const isFinished = (franchise.listMode || 'finish') === 'finished';
  const isOrdered = franchise.franchiseOrderMode === 'ordered';
  const movieCount = entries.filter(e => e.entryType !== 'Show').length;
  const showCount = entries.filter(e => e.entryType === 'Show').length;
  const countSummary = [
    movieCount ? `${movieCount} ${movieCount === 1 ? 'Movie' : 'Movies'}` : '',
    showCount ? `${showCount} ${showCount === 1 ? 'Show' : 'Shows'}` : ''
  ].filter(Boolean).join(' · ') || '0 items';

  return `
    <div class="modal-backdrop" data-action="close-modal-backdrop">
      <div class="modal-card wide" data-expand-view="franchise">
        <div class="modal-header">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0;">
            <h2 class="modal-title">${esc(franchise.title)} <span style="color:var(--text-dim);font-weight:400;font-size:13px;">· ${esc(countSummary)}</span></h2>
            ${isFinished && franchise.rating ? renderRatingBadgeHtml(franchise.rating, settings.ratingSystem, false) : ''}
          </div>
          <button class="btn btn-sm" data-action="close-modal">✕ Close</button>
        </div>

        <div class="modal-body">
          <div class="detail-layout">
            <div class="detail-poster-wrap" style="aspect-ratio:${esc(ratio)};">
              ${franchise.posterUrl
                ? `<img class="poster-img ${franchise.hdSharpen ? 'hd-sharpen' : ''} ${franchise.themeGrade ? 'theme-grade' : ''}" src="${esc(franchise.posterUrl)}" alt="${esc(franchise.title)}" style="${posterTransformStyle(franchise.posterCrop)}" />`
                : `<div class="poster-fallback">${esc(franchise.title)}</div>`
              }
            </div>

            <div>
              <div class="section-label-row" style="margin-top:0;">
                <div class="detail-section-label">Overview</div>
                ${editOn ? `
                  <div class="inline-meta-actions">
                    <button type="button" class="meta-mini-btn" data-action="start-desc-edit" data-scope="detail">Edit</button>
                    ${franchise.description ? `<button type="button" class="meta-mini-btn danger" data-action="remove-desc" data-scope="detail">Remove</button>` : ''}
                  </div>
                ` : ''}
              </div>
              ${renderDescriptionBlockHtml(franchise.description, 'detail')}

              ${isFinished && editOn ? `
                <div style="margin-top:12px;">
                  <div class="detail-section-label">Franchise Rating</div>
                  ${renderRatingSelectorHtml(franchise.rating || '', settings.ratingSystem, 'detail')}
                </div>
              ` : ''}

              <div class="franchise-section-bar">
                <div class="detail-section-label" style="margin:0;">Movies &amp; Shows in Franchise (${entries.length})</div>
                <div class="order-mode-toggle" title="Switch between Unordered and Ordered watch list">
                  <button
                    type="button"
                    class="order-mode-btn ${!isOrdered ? 'active' : ''}"
                    data-action="set-franchise-order-mode"
                    data-mode="unordered"
                  >Unordered</button>
                  <button
                    type="button"
                    class="order-mode-btn ${isOrdered ? 'active' : ''}"
                    data-action="set-franchise-order-mode"
                    data-mode="ordered"
                  >Ordered (1, 2, 3…)</button>
                </div>
              </div>

              ${entries.length === 0
                ? `<div class="empty-state" style="padding:22px 14px;font-size:13px;">No entries fetched yet. Click <strong>↻ Refresh from Web/API</strong> or <strong>Edit Details</strong> to add movies/shows.</div>`
                : `<div class="franchise-entries-grid">
                    ${entries.map((en, idx) => `
                      <div class="franchise-entry-card" data-action="open-franchise-entry" data-entry-id="${esc(en.id)}" title="${esc(en.title)}">
                        <div class="franchise-entry-poster">
                          ${isOrdered ? `<span class="franchise-order-badge">#${idx + 1}</span>` : ''}
                          ${isFinished && en.rating && !editOn ? renderRatingBadgeHtml(en.rating, settings.ratingSystem, true) : ''}
                          ${en.posterUrl
                            ? `<img src="${esc(en.posterUrl)}" alt="${esc(en.title)}" loading="lazy" style="${posterTransformStyle(en.posterCrop)}" />
                              <div class="poster-hover-overlay">
                                <div class="poster-hover-title">${esc(en.title)}</div>
                                ${en.year ? `<div class="poster-hover-year">${esc(en.year)}</div>` : ''}
                              </div>`
                            : `<div class="poster-fallback" style="font-size:11.5px;">${esc(en.title)}</div>`
                          }
                          <span class="franchise-entry-badge">${esc(en.entryType || 'Movie')}</span>
                          ${editOn ? `<button type="button" class="franchise-entry-del" data-action="remove-franchise-entry" data-entry-id="${esc(en.id)}" title="Remove from franchise">✕</button>` : ''}
                        </div>
                        ${editOn && isOrdered ? `
                          <div class="franchise-entry-info" style="padding:6px;">
                            <div class="franchise-entry-reorder" style="margin-top:0;">
                              <button type="button" data-action="move-franchise-entry" data-entry-id="${esc(en.id)}" data-dir="-1" ${idx === 0 ? 'disabled' : ''} title="Move earlier in watch order">←</button>
                              <button type="button" data-action="move-franchise-entry" data-entry-id="${esc(en.id)}" data-dir="1" ${idx === entries.length - 1 ? 'disabled' : ''} title="Move later in watch order">→</button>
                            </div>
                          </div>
                        ` : ''}
                      </div>
                    `).join('')}
                  </div>`
              }

              ${editOn ? `
                <div class="franchise-add-box">
                  <label class="label">+ Add Movie or Show to ${esc(franchise.title)}</label>
                  <div style="display:flex;gap:8px;">
                    <input id="franchise-add-input" class="input" style="padding:7px 10px;font-size:13px;" placeholder="Search a movie or TV show (e.g. Harry Potter show)..." value="${esc(ui.franchiseSearchQuery)}" />
                    <button type="button" class="btn btn-primary btn-sm" data-action="run-franchise-add-search">Search</button>
                  </div>
                  ${ui.franchiseSearchLoading ? `<div style="font-size:12px;color:var(--text-muted);margin-top:8px;">Searching...</div>` : ''}
                  ${ui.franchiseSearchResults.length > 0 ? `
                    <div style="margin-top:8px;max-height:210px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;background:var(--surface);">
                      ${ui.franchiseSearchResults.map((r, i) => `
                        <div class="search-result-item" style="padding:7px 10px;">
                          ${r.posterUrl ? `<img class="search-thumb" style="width:32px;height:46px;" src="${esc(r.posterUrl)}" alt="" />` : `<div class="search-thumb-placeholder" style="width:32px;height:46px;">—</div>`}
                          <div class="search-info">
                            <div class="search-title" style="font-size:13px;">${esc(r.title)} ${r.year ? `<span style="color:var(--text-dim);">(${esc(r.year)})</span>` : ''}</div>
                            <div class="search-sub"><span class="source-tag">${esc(r.sourceProvider)}</span><span>${esc(r.category)}</span></div>
                          </div>
                          <button type="button" class="btn btn-primary btn-sm" data-action="attach-franchise-entry" data-idx="${i}">+ Add</button>
                        </div>
                      `).join('')}
                    </div>
                  ` : ''}
                </div>
              ` : ''}
            </div>
          </div>
        </div>

        <div class="modal-footer">
          <button class="btn btn-danger btn-sm" data-action="confirm-delete-item" data-item-id="${esc(franchise.id)}">Remove</button>
          <button class="btn btn-sm" data-action="refresh-detail-meta" data-item-id="${esc(franchise.id)}" ${ui.detailRefreshing ? 'disabled' : ''}>
            ${ui.detailRefreshing ? 'Refreshing...' : '↻ Refresh from Web/API'}
          </button>
          <button class="btn btn-sm ${editOn ? 'btn-primary' : ''}" data-action="toggle-detail-edit">
            ${editOn ? 'Done Editing' : 'Edit Details'}
          </button>
          <button class="btn btn-sm" data-action="edit-item" data-item-id="${esc(franchise.id)}">Crop / Poster</button>
          ${!isFinished ? `<button class="btn btn-primary btn-sm" data-action="transfer-to-finished" data-item-id="${esc(franchise.id)}">✓ finished</button>` : ''}
        </div>
      </div>
    </div>
  `;
}

function renderDetailModalHtml() {
  const ctx = getActiveDetailRecord();
  if (!ctx) return '';
  const { record: item, parent, isChildEntry } = ctx;
  const tab = store.getTab(parent.tabId);
  const tabType = isChildEntry ? 'media' : (tab?.type || item.mediaType || 'media');

  if (tabType === 'franchise') {
    return renderFranchiseModalHtml(parent);
  }

  const ratio = item.aspectRatio || defaultAspectRatioForItem(item);
  const isWide = ratio === '16/9';
  const editOn = ui.detailEditMode;

  if (tabType === 'book') {
    const googleUrl = `https://www.google.com/search?q=${encodeURIComponent(`${item.title} ${item.author || ''} book`.trim())}`;
    const seriesLabel = item.seriesName
      ? `${item.seriesName}${item.seriesTotal ? ` (${item.seriesTotal} books in series)` : ''}`
      : (item.seriesTotal ? `${item.seriesTotal} books in series` : '');

    return `
      <div class="modal-backdrop" data-action="close-modal-backdrop">
        <div class="modal-card" data-expand-view="book">
          <div class="modal-header">
            <h2 class="modal-title">${esc(item.title)}</h2>
            <button class="btn btn-sm" data-action="close-modal">✕ Close</button>
          </div>
          <div class="modal-body">
            <div class="detail-layout ${isWide ? 'wide-media' : ''}">
              <div class="detail-poster-wrap" style="aspect-ratio:${esc(ratio)};">
                ${item.posterUrl
                  ? `<img class="poster-img ${item.hdSharpen ? 'hd-sharpen' : ''}" src="${esc(item.posterUrl)}" alt="${esc(item.title)}" style="${posterTransformStyle(item.posterCrop)}" />`
                  : `<div class="poster-fallback">${esc(item.title)}</div>`
                }
              </div>
              <div>
                <div class="detail-section-label" style="margin-top:0;">Author</div>
                <div style="font-size:15px;font-weight:600;">${esc(item.author || 'Not found')}</div>

                <div class="detail-section-label">Book Details</div>
                <div class="meta-pill-row">
                  ${item.pages ? `<span class="meta-pill">${esc(item.pages)} pages</span>` : '<span class="meta-pill">Pages unavailable</span>'}
                  ${seriesLabel ? `<span class="meta-pill">${esc(seriesLabel)}</span>` : ''}
                  ${item.originalLanguage ? `<span class="meta-pill">${esc(item.originalLanguage)}</span>` : ''}
                </div>

                <div class="section-label-row">
                  <div class="detail-section-label">Description</div>
                  ${editOn ? `
                    <div class="inline-meta-actions">
                      <button type="button" class="meta-mini-btn" data-action="start-desc-edit" data-scope="detail">Edit</button>
                      ${item.description ? `<button type="button" class="meta-mini-btn danger" data-action="remove-desc" data-scope="detail">Remove</button>` : ''}
                    </div>
                  ` : ''}
                </div>
                ${renderDescriptionBlockHtml(item.description, 'detail')}

                <div style="margin-top:18px;display:flex;gap:8px;flex-wrap:wrap;">
                  <a class="btn btn-primary" href="${esc(googleUrl)}" target="_blank" rel="noopener noreferrer">Search on Google ↗</a>
                  ${item.sourceUrl ? `<a class="btn" href="${esc(item.sourceUrl)}" target="_blank" rel="noopener noreferrer">Open Saved Link ↗</a>` : ''}
                </div>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-danger btn-sm" data-action="confirm-delete-item" data-item-id="${esc(item.id)}">Remove</button>
            <button class="btn btn-sm ${editOn ? 'btn-primary' : ''}" data-action="toggle-detail-edit">${editOn ? 'Done Editing' : 'Edit Details'}</button>
            <button class="btn btn-sm" data-action="edit-item" data-item-id="${esc(item.id)}">Crop / Cover</button>
            ${(parent.listMode || 'finish') !== 'finished' ? `<button class="btn btn-primary btn-sm" data-action="transfer-to-finished" data-item-id="${esc(item.id)}">✓ finished</button>` : ''}
          </div>
        </div>
      </div>
    `;
  }

  // Movies / Shows / Documentaries / Anime / Comics (and Franchise child entry) expanded view
  const { settings } = store.getState();
  const isFinished = (parent.listMode || 'finish') === 'finished';
  const displayGenres = isFinished ? getCombinedGenres(item) : (item.genres || []);

  const hasDirectYt = Boolean(item.isYouTube && item.sourceUrl);
  const trailerHref = hasDirectYt
    ? item.sourceUrl
    : `https://www.youtube.com/results?search_query=${encodeURIComponent(`${item.title} trailer`)}`;
  const trailerLabel = hasDirectYt
    ? (item.isPlaylist ? 'Open YouTube Playlist ↗' : 'Watch on YouTube ↗')
    : 'Watch Trailer on YouTube ↗';

  return `
    <div class="modal-backdrop" data-action="close-modal-backdrop">
      <div class="modal-card wide" data-expand-view="media">
        <div class="modal-header">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0;">
            ${isChildEntry ? `<button class="btn btn-sm" data-action="back-to-franchise">← ${esc(parent.title)}</button>` : ''}
            <h2 class="modal-title">${esc(item.title)} ${item.year ? `<span style="color:var(--text-dim);font-weight:400;">(${esc(item.year)})</span>` : ''}</h2>
            ${isFinished && item.rating ? renderRatingBadgeHtml(item.rating, settings.ratingSystem, false) : ''}
          </div>
          <button class="btn btn-sm" data-action="close-modal">✕ Close</button>
        </div>
        <div class="modal-body">
          <div class="detail-layout ${isWide ? 'wide-media' : ''}">
            <div class="detail-poster-wrap" style="aspect-ratio:${esc(ratio)};">
              ${item.posterUrl
                ? `<img class="poster-img ${item.hdSharpen ? 'hd-sharpen' : ''} ${item.themeGrade ? 'theme-grade' : ''}" src="${esc(item.posterUrl)}" alt="${esc(item.title)}" style="${posterTransformStyle(item.posterCrop)}" />`
                : `<div class="poster-fallback">${esc(item.title)}</div>`
              }
            </div>

            <div>
              ${renderRuntimePillsHtml(item) ? `
                <div class="meta-pill-row" style="margin-bottom:12px;">
                  ${renderRuntimePillsHtml(item)}
                </div>
              ` : ''}

              <div class="section-label-row" style="margin-top:0;">
                <div class="detail-section-label">Description</div>
                ${editOn ? `
                  <div class="inline-meta-actions">
                    <button type="button" class="meta-mini-btn" data-action="start-desc-edit" data-scope="detail">Edit</button>
                    ${item.description ? `<button type="button" class="meta-mini-btn danger" data-action="remove-desc" data-scope="detail">Remove</button>` : ''}
                  </div>
                ` : ''}
              </div>
              ${renderDescriptionBlockHtml(item.description, 'detail')}

              ${isFinished && editOn ? `
                <div style="margin-top:12px;">
                  <div class="detail-section-label">Rating (${esc(settings.ratingSystem?.name || 'Tier Rating')})</div>
                  ${renderRatingSelectorHtml(item.rating || '', settings.ratingSystem, 'detail')}
                </div>
              ` : ''}

              <div class="field-row" style="margin-top:12px;">
                <div>
                  <div class="detail-section-label">Genres</div>
                  <div class="meta-pill-row">
                    ${displayGenres.length
                      ? displayGenres.map(g => `<span class="meta-pill">${esc(g)}</span>`).join('')
                      : `<span style="font-size:13px;color:var(--text-dim);">None extracted</span>`
                    }
                  </div>
                </div>
                <div>
                  <div class="detail-section-label">Original Language</div>
                  <div class="meta-pill-row">
                    <span class="meta-pill">${esc(item.originalLanguage || 'Not detected')}</span>
                  </div>
                </div>
              </div>

              ${isFinished && editOn
                ? renderGenrePickerHtml(displayGenres, item.genres || [], settings.customGenres || [], 'detail')
                : ''
              }

              <div class="detail-section-label">Available On (OTT)</div>
              <div class="ott-icons-row">
                ${renderOttIconsHtml(item.ottPlatforms)}
              </div>

              <div class="section-label-row">
                <div class="detail-section-label">Cast</div>
                ${editOn && (item.cast || []).length ? `
                  <div class="inline-meta-actions">
                    <button type="button" class="meta-mini-btn danger" data-action="clear-all-cast" data-scope="detail">Remove All</button>
                  </div>
                ` : ''}
              </div>
              <div class="cast-column">
                ${renderCastListHtml(item.cast, 'detail', editOn)}
              </div>

              <div style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap;">
                <a class="btn btn-primary" href="${esc(trailerHref)}" target="_blank" rel="noopener noreferrer">${trailerLabel}</a>
                ${item.sourceUrl && !hasDirectYt ? `<a class="btn" href="${esc(item.sourceUrl)}" target="_blank" rel="noopener noreferrer">Open Source Link ↗</a>` : ''}
              </div>
            </div>
          </div>
        </div>
        <div class="modal-footer">
          ${!isChildEntry ? `<button class="btn btn-danger btn-sm" data-action="confirm-delete-item" data-item-id="${esc(item.id)}">Remove</button>` : ''}
          <button class="btn btn-sm" data-action="refresh-detail-meta" data-item-id="${esc(parent.id)}" ${ui.detailRefreshing ? 'disabled' : ''}>
            ${ui.detailRefreshing ? 'Refreshing...' : '↻ Refresh from Web/API'}
          </button>
          <button class="btn btn-sm ${editOn ? 'btn-primary' : ''}" data-action="toggle-detail-edit">
            ${editOn ? 'Done Editing' : 'Edit Details'}
          </button>
          ${!isChildEntry
            ? `<button class="btn btn-sm" data-action="edit-item" data-item-id="${esc(item.id)}">Crop / Poster</button>`
            : `<button class="btn btn-sm" data-action="edit-franchise-entry-poster" data-item-id="${esc(parent.id)}" data-entry-id="${esc(item.id)}">Crop / Poster</button>`
          }
          ${!isFinished
            ? (!isChildEntry
                ? `<button class="btn btn-primary btn-sm" data-action="transfer-to-finished" data-item-id="${esc(item.id)}">✓ finished</button>`
                : `<button class="btn btn-primary btn-sm" data-action="transfer-franchise-entry-to-finished" data-item-id="${esc(parent.id)}" data-entry-id="${esc(item.id)}">✓ finished</button>`)
            : ''
          }
        </div>
      </div>
    </div>
  `;
}

// ==========================================================================
// Add / Poster Crop Modal (NO manual edit of desc/OTT/language/cast!)
// ==========================================================================
async function openAddEditorFromResult(rawResult, forcedTabId = null) {
  const { tabs, settings } = store.getState();

  let defaultTab = tabs.find(t => t.id === forcedTabId);
  if (!defaultTab && rawResult.suggestedTabId) {
    defaultTab = tabs.find(t => t.id === rawResult.suggestedTabId);
  }
  if (!defaultTab) {
    if (rawResult.mediaType === 'book') defaultTab = tabs.find(t => t.type === 'book');
    else if (rawResult.mediaType === 'comic') defaultTab = tabs.find(t => t.type === 'comic');
    else if (rawResult.mediaType === 'text') defaultTab = tabs.find(t => t.type === 'text');
    else defaultTab = tabs.find(t => t.id === 'movies') || tabs[0];
  }

  const isYouTube = Boolean(rawResult.isYouTube);
  // YouTube-based links default to Thumbnail (16/9); Movies/Shows/Docs/Books/Comics default to Poster (2/3)
  const defaultRatio = isYouTube ? '16/9' : '2/3';

  ui.editorEditingId = null;
  ui.editorEditingEntryId = null;
  ui.editorTransferringToFinished = false;
  ui.editorTransferringToFinished = false;
  ui.editorEnriching = true;
  ui.genrePickerSearch = '';
  ui.editorDraft = {
    listMode: ui.listMode,
    tabId: defaultTab.id,
    subTabId: defaultTab.hasSubTabs ? (defaultTab.subTabs[0]?.id || null) : null,
    title: rawResult.title || '',
    year: rawResult.year || '',
    mediaType: rawResult.mediaType || defaultTab.type,
    description: rawResult.description || '',
    genres: [...(rawResult.genres || [])],
    customGenres: [...(rawResult.genres || [])],
    rating: '',
    franchiseOrderMode: 'unordered',
    originalLanguage: rawResult.originalLanguage || '',
    runtime: rawResult.runtime || null,
    episodeRuntime: rawResult.episodeRuntime || null,
    seasons: rawResult.seasons || null,
    episodes: rawResult.episodes || null,
    cast: [...(rawResult.cast || [])],
    ottPlatforms: [...(rawResult.ottPlatforms || [])],
    author: rawResult.author || '',
    pages: rawResult.pages || '',
    seriesName: rawResult.seriesName || '',
    seriesTotal: rawResult.seriesTotal || '',
    sourceUrl: rawResult.sourceUrl || '',
    isYouTube,
    isPlaylist: Boolean(rawResult.isPlaylist),
    sourceProvider: rawResult.sourceProvider || 'Manual',
    tmdbId: rawResult.tmdbId || null,
    tmdbType: rawResult.tmdbType || null,
    tmdbCollectionId: rawResult.tmdbCollectionId || null,
    tvmazeId: rawResult.tvmazeId || null,
    imdbId: rawResult.imdbId || null,
    franchiseEntries: Array.isArray(rawResult.franchiseEntries) ? [...rawResult.franchiseEntries] : [],
    posterUrl: upgradePosterUrlToHD(rawResult.posterUrl || ''),
    posterCandidates: (rawResult.posterCandidates || []).map(upgradePosterUrlToHD).filter(Boolean),
    aspectRatio: defaultRatio,
    posterCrop: { zoom: 100, x: 50, y: 50 },
    hdSharpen: settings.defaultHdSharpen,
    themeGrade: settings.defaultThemeGrade
  };

  ui.modal = 'editor';
  renderModal();

  // Auto-extract description, original language, genres, OTT, and cast with photos from internet/APIs
  if (rawResult.title) {
    try {
      const enriched = await enrichItemDetails(rawResult, { apis: settings.apis, region: settings.region });
      if (ui.modal === 'editor' && ui.editorDraft) {
        if (enriched.description) ui.editorDraft.description = enriched.description;
        if (enriched.genres?.length) {
          ui.editorDraft.genres = enriched.genres;
          const cur = ui.editorDraft.customGenres || [];
          const seen = new Set(cur.map(g => g.toLowerCase()));
          const merged = [...cur];
          for (const g of enriched.genres) {
            if (!seen.has(g.toLowerCase())) {
              seen.add(g.toLowerCase());
              merged.push(g);
            }
          }
          ui.editorDraft.customGenres = merged;
        }
        if (enriched.originalLanguage) ui.editorDraft.originalLanguage = enriched.originalLanguage;
        if (enriched.runtime) ui.editorDraft.runtime = enriched.runtime;
        if (enriched.episodeRuntime) ui.editorDraft.episodeRuntime = enriched.episodeRuntime;
        if (enriched.seasons) ui.editorDraft.seasons = enriched.seasons;
        if (enriched.episodes) ui.editorDraft.episodes = enriched.episodes;
        if (enriched.cast?.length) ui.editorDraft.cast = enriched.cast;
        if (enriched.ottPlatforms?.length) ui.editorDraft.ottPlatforms = enriched.ottPlatforms;
        if (enriched.tmdbId) {
          ui.editorDraft.tmdbId = enriched.tmdbId;
          ui.editorDraft.tmdbType = enriched.tmdbType;
        }
        if (enriched.tmdbCollectionId) ui.editorDraft.tmdbCollectionId = enriched.tmdbCollectionId;
        if (enriched.franchiseEntries?.length) ui.editorDraft.franchiseEntries = enriched.franchiseEntries;
      }
    } finally {
      ui.editorEnriching = false;
      if (ui.modal === 'editor') renderModal();
    }
  } else {
    ui.editorEnriching = false;
    if (ui.modal === 'editor') renderModal();
  }
}

function openEditModalForExisting(itemId, entryId = null) {
  const item = store.getItem(itemId);
  if (!item) return;
  ui.editorEditingId = item.id;
  ui.editorEditingEntryId = entryId;
  ui.editorTransferringToFinished = false;
  ui.editorEnriching = false;
  const targetRecord = entryId
    ? (item.franchiseEntries || []).find(e => e.id === entryId)
    : item;
  if (!targetRecord) return;
  ui.editorDraft = {
    ...JSON.parse(JSON.stringify(targetRecord)),
    tabId: item.tabId,
    listMode: item.listMode || 'finish',
    aspectRatio: targetRecord.aspectRatio || defaultAspectRatioForItem(targetRecord),
    posterCrop: { zoom: 100, x: 50, y: 50, rotate: 0, flipH: false, flipV: false, ...(targetRecord.posterCrop || {}) },
    posterCandidates: targetRecord.posterUrl ? [targetRecord.posterUrl] : []
  };
  ui.modal = 'editor';
  renderModal();
}

function findMatchingFinishedFranchise(parentFranchise) {
  if (!parentFranchise) return null;
  const { items } = store.getState();
  const normParent = normLibraryTitle(parentFranchise.title);
  return items.find(f => {
    if (f.id === parentFranchise.id) return false;
    if ((f.listMode || 'finish') !== 'finished') return false;
    const isFranchise = f.mediaType === 'franchise' || f.tabId === 'franchise';
    if (!isFranchise) return false;
    if (parentFranchise.tmdbCollectionId && f.tmdbCollectionId && Number(parentFranchise.tmdbCollectionId) === Number(f.tmdbCollectionId)) {
      return true;
    }
    return Boolean(normParent && normLibraryTitle(f.title) === normParent);
  }) || null;
}

function openTransferToFinishedModal(itemId, entryId = null) {
  const item = store.getItem(itemId);
  if (!item) return;
  const targetRecord = entryId
    ? (item.franchiseEntries || []).find(e => e.id === entryId)
    : item;
  if (!targetRecord) return;

  ui.editorEditingId = item.id;
  ui.editorEditingEntryId = entryId;
  ui.editorTransferringToFinished = true;
  ui.editorEnriching = false;
  ui.genrePickerSearch = '';
  const existingCustomGenres = Array.isArray(targetRecord.customGenres) && targetRecord.customGenres.length
    ? [...targetRecord.customGenres]
    : [...(targetRecord.genres || [])];
  ui.editorDraft = {
    ...JSON.parse(JSON.stringify(targetRecord)),
    tabId: item.tabId,
    listMode: 'finished',
    rating: targetRecord.rating || '',
    customGenres: existingCustomGenres,
    aspectRatio: targetRecord.aspectRatio || defaultAspectRatioForItem(targetRecord),
    posterCrop: { zoom: 100, x: 50, y: 50, rotate: 0, flipH: false, flipV: false, ...(targetRecord.posterCrop || {}) },
    posterCandidates: targetRecord.posterUrl ? [targetRecord.posterUrl] : []
  };
  ui.modal = 'editor';
  renderModal();
}

function renderEditorModalHtml() {
  const d = ui.editorDraft;
  if (!d) return '';
  const { tabs, settings } = store.getState();
  const targetTab = store.getTab(d.tabId) || tabs[0];
  const isTextOnly = targetTab.type === 'text';
  const isBook = targetTab.type === 'book';
  const isFinishedDraft = (d.listMode || ui.listMode) === 'finished';
  const ratio = d.aspectRatio || (d.isYouTube ? '16/9' : '2/3');

  return `
    <div class="modal-backdrop" data-action="close-modal-backdrop">
      <div class="modal-card wide">
        <div class="modal-header">
          <h2 class="modal-title">${(() => {
            if (ui.editorTransferringToFinished && ui.editorEditingEntryId) {
              const p = store.getItem(ui.editorEditingId);
              return `Move to finished · ${esc(p?.title || 'Franchise')}`;
            }
            return ui.editorTransferringToFinished
              ? 'Move to finished'
              : (ui.editorEditingId ? 'Crop Poster & Move Item' : 'Select Tab & Adjust Poster');
          })()}</h2>
          <button class="btn btn-sm" data-action="close-modal">✕ Close</button>
        </div>

        <div class="modal-body">
          <div class="field-row">
            <div class="field">
              <label class="label">Destination Tab</label>
              <select id="ed-tab" class="select">
                ${tabs.map(t => `<option value="${esc(t.id)}" ${t.id === targetTab.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
              </select>
            </div>
            ${targetTab.hasSubTabs ? `
              <div class="field">
                <label class="label">Sub-Tab / Group</label>
                <select id="ed-subtab" class="select">
                  ${targetTab.subTabs.map(s => `<option value="${esc(s.id)}" ${s.id === d.subTabId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
                </select>
              </div>
            ` : `
              <div class="field">
                <label class="label">Title</label>
                <input id="ed-title" class="input" value="${esc(d.title)}" />
              </div>
            `}
          </div>

          ${targetTab.hasSubTabs ? `
            <div class="field">
              <label class="label">Title</label>
              <input id="ed-title" class="input" value="${esc(d.title)}" />
            </div>
          ` : ''}

          ${!isTextOnly ? `
            <div class="poster-editor-grid" style="margin-bottom:18px;padding-bottom:16px;border-bottom:1px solid var(--border);">
              <div class="crop-stage-wrap">
                <div
                  id="crop-stage"
                  class="crop-stage ${ratio === '16/9' ? 'ratio-wide' : ''}"
                  style="aspect-ratio:${esc(ratio)};"
                  title="Drag to reposition"
                >
                  ${d.posterUrl
                    ? `<img id="crop-preview-img" class="poster-img ${d.hdSharpen ? 'hd-sharpen' : ''} ${d.themeGrade ? 'theme-grade' : ''}" src="${esc(d.posterUrl)}" alt="" style="${posterTransformStyle(d.posterCrop)}" />`
                    : `<div class="poster-fallback">Paste HD poster URL or pick from Google Images</div>`
                  }
                  <span id="crop-res-badge" class="crop-res-badge">—</span>
                </div>
                <div style="font-size:11.5px;color:var(--text-dim);text-align:center;margin-top:6px;">
                  Drag to reposition · ${esc(ratio)}
                </div>
              </div>

              <div>
                <label class="label">Aspect Ratio ${d.isYouTube ? '(YouTube defaults to 16:9 Thumbnail)' : '(Movies/Shows/Docs default to 2:3 Poster)'}</label>
                <div class="chip-group" style="margin-bottom:12px;">
                  ${ASPECT_RATIOS.map(ar => `
                    <button
                      type="button"
                      class="chip ${ratio === ar.id ? 'active' : ''}"
                      data-action="set-editor-ratio"
                      data-ratio="${ar.id}"
                    >${ar.label}</button>
                  `).join('')}
                </div>

                <label class="label">Poster Picker &amp; HD Quality</label>
                ${d.posterCandidates.length > 0 ? `
                  <div class="candidate-strip">
                    ${d.posterCandidates.map((url, i) => `
                      <img class="candidate-thumb ${url === d.posterUrl ? 'active' : ''}" src="${esc(url)}" data-action="pick-poster-candidate" data-idx="${i}" alt="" />
                    `).join('')}
                  </div>
                ` : ''}

                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
                  <a class="btn btn-sm" href="${esc(buildGoogleImagesHdUrl(d.title))}" target="_blank" rel="noopener noreferrer">Google Images HD (Exact Title) ↗</a>
                  <a class="btn btn-sm" href="${esc(buildGoogleImagesHdUrl(d.title, isBook ? 'book cover' : 'poster'))}" target="_blank" rel="noopener noreferrer">+ ${isBook ? 'Book Cover' : 'Poster'} ↗</a>
                  <label class="btn btn-sm" style="margin:0;">
                    Upload File
                    <input id="ed-poster-file" type="file" accept="image/*" class="hidden" />
                  </label>
                </div>

                <div class="field">
                  <input id="ed-poster-url" class="input" placeholder="Paste HD image URL (auto-upgrades CDN thumbnails)..." value="${esc(d.posterUrl)}" />
                </div>

                <div class="slider-row">
                  <span>Zoom</span>
                  <input id="ed-zoom" type="range" min="100" max="250" value="${d.posterCrop.zoom}" />
                  <span id="ed-zoom-val">${d.posterCrop.zoom}%</span>
                </div>
                <div class="slider-row">
                  <span>Left / Right</span>
                  <input id="ed-pan-x" type="range" min="0" max="100" value="${d.posterCrop.x}" />
                  <span id="ed-pan-x-val">${d.posterCrop.x}%</span>
                </div>
                <div class="slider-row">
                  <span>Up / Down</span>
                  <input id="ed-pan-y" type="range" min="0" max="100" value="${d.posterCrop.y}" />
                  <span id="ed-pan-y-val">${d.posterCrop.y}%</span>
                </div>

                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:10px;">
                  <button type="button" class="btn btn-sm" data-action="rotate-poster-ccw" title="Rotate 90° left">↶ -90°</button>
                  <button type="button" class="btn btn-sm" data-action="rotate-poster-cw" title="Rotate 90° right">↷ +90°</button>
                  <button type="button" class="btn btn-sm ${d.posterCrop?.flipH ? 'btn-primary' : ''}" data-action="toggle-poster-fliph" title="Flip horizontally">⇄ Flip H</button>
                  <button type="button" class="btn btn-sm ${d.posterCrop?.flipV ? 'btn-primary' : ''}" data-action="toggle-poster-flipv" title="Flip vertically">⇅ Flip V</button>
                  ${Number(d.posterCrop?.rotate || 0) !== 0 ? `<span class="meta-pill" style="font-size:11px;">${((Number(d.posterCrop.rotate) % 360) + 360) % 360}°</span>` : ''}
                </div>

                <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:10px;font-size:12.5px;">
                  <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                    <input id="ed-hd-sharpen" type="checkbox" ${d.hdSharpen ? 'checked' : ''} /> HD Sharpen
                  </label>
                  <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
                    <input id="ed-theme-grade" type="checkbox" ${d.themeGrade ? 'checked' : ''} /> Match Theme
                  </label>
                  <button type="button" class="btn btn-sm" data-action="reset-crop">Reset Crop</button>
                </div>
              </div>
            </div>

            ${isFinishedDraft ? `
              <div class="settings-card" style="margin-bottom:14px;">
                <label class="label">Rating — ${esc(settings.ratingSystem?.name || 'Tier Rating')} (finished only)</label>
                ${renderRatingSelectorHtml(d.rating || '', settings.ratingSystem, 'editor')}
                ${renderGenrePickerHtml(d.customGenres || d.genres || [], d.genres || [], settings.customGenres || [], 'editor')}
              </div>
            ` : ''}

            <div class="auto-meta-box">
              <div class="auto-meta-header">
                <strong>${ui.editorEnriching ? 'Extracting metadata from internet / APIs...' : 'Auto-Extracted from Source / Internet'}</strong>
                <button class="btn btn-sm" data-action="refresh-editor-meta" ${ui.editorEnriching ? 'disabled' : ''}>↻ Re-extract</button>
              </div>
              ${isBook ? `
                <div class="meta-pill-row" style="margin-bottom:8px;">
                  <span class="meta-pill">Author: ${esc(d.author || '—')}</span>
                  <span class="meta-pill">Pages: ${esc(d.pages || '—')}</span>
                  ${d.originalLanguage ? `<span class="meta-pill">${esc(d.originalLanguage)}</span>` : ''}
                </div>
                <div class="section-label-row" style="margin-top:6px;">
                  <div class="detail-section-label">Description</div>

                </div>
                ${renderDescriptionBlockHtml(d.description, 'editor')}
              ` : `
                <div class="meta-pill-row" style="margin-bottom:8px;">
                  ${d.franchiseEntries?.length ? `<span class="meta-pill">${d.franchiseEntries.length} Movies / Shows in Franchise</span>` : ''}
                  <span class="meta-pill">Language: ${esc(d.originalLanguage || (d.mediaType === 'franchise' ? 'Franchise' : 'Detecting...'))}</span>
                  ${renderRuntimePillsHtml(d)}
                  ${(d.genres || []).map(g => `<span class="meta-pill">${esc(g)}</span>`).join('')}
                </div>
                <div class="section-label-row" style="margin-top:6px;">
                  <div class="detail-section-label">Description</div>

                </div>
                ${renderDescriptionBlockHtml(d.description, 'editor')}
                <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
                  <span style="font-size:11.5px;color:var(--text-dim);text-transform:uppercase;font-weight:700;">OTT:</span>
                  <div class="ott-icons-row">${renderOttIconsHtml(d.ottPlatforms)}</div>
                </div>
                <div class="section-label-row" style="margin-top:6px;">
                  <div class="detail-section-label">Cast (${(d.cast || []).length})</div>

                </div>
                <div class="cast-column" style="max-height:160px;">
                  ${renderCastListHtml(d.cast, 'editor', false)}
                </div>
              `}
            </div>
          ` : `
            <div class="field">
              <label class="label">YouTube Video / Playlist or Lecture URL</label>
              <input id="ed-source-url" class="input" placeholder="https://www.youtube.com/playlist?list=... or lecture URL" value="${esc(d.sourceUrl)}" />
            </div>
          `}
        </div>

        <div class="modal-footer">
          <button class="btn" data-action="close-modal">Cancel</button>
          <button class="btn btn-primary" data-action="save-editor">${ui.editorTransferringToFinished ? 'Move to finished' : (ui.editorEditingId ? 'Save Changes' : `Add to ${esc(targetTab.name)}`)}</button>
        </div>
      </div>
    </div>
  `;
}

function bindEditorLiveEvents() {
  if (ui.cropCleanup) {
    ui.cropCleanup();
    ui.cropCleanup = null;
  }
  const d = ui.editorDraft;
  if (!d) return;

  document.getElementById('ed-tab')?.addEventListener('change', (e) => {
    syncEditorInputsToDraft();
    const newTab = store.getTab(e.target.value);
    d.tabId = newTab.id;
    d.subTabId = newTab.hasSubTabs ? (newTab.subTabs[0]?.id || null) : null;
    renderModal();
  });

  const updatePreviewImg = () => {
    const img = document.getElementById('crop-preview-img');
    if (img) {
      img.style.cssText = posterTransformStyle(d.posterCrop);
      img.classList.toggle('hd-sharpen', Boolean(d.hdSharpen));
      img.classList.toggle('theme-grade', Boolean(d.themeGrade));
    }
    const zv = document.getElementById('ed-zoom-val');
    const xv = document.getElementById('ed-pan-x-val');
    const yv = document.getElementById('ed-pan-y-val');
    if (zv) zv.textContent = `${d.posterCrop.zoom}%`;
    if (xv) xv.textContent = `${d.posterCrop.x}%`;
    if (yv) yv.textContent = `${d.posterCrop.y}%`;
    const xs = document.getElementById('ed-pan-x');
    const ys = document.getElementById('ed-pan-y');
    if (xs) xs.value = d.posterCrop.x;
    if (ys) ys.value = d.posterCrop.y;
  };

  const previewImg = document.getElementById('crop-preview-img');
  const resBadge = document.getElementById('crop-res-badge');
  if (previewImg && resBadge) {
    const showRes = () => {
      if (previewImg.naturalWidth > 0) {
        resBadge.textContent = `${previewImg.naturalWidth}×${previewImg.naturalHeight}`;
      }
    };
    previewImg.addEventListener('load', showRes);
    showRes();
  }

  const stage = document.getElementById('crop-stage');
  if (stage) {
    ui.cropCleanup = bindCropDrag(stage, () => d.posterCrop, ({ x, y }) => {
      d.posterCrop.x = x;
      d.posterCrop.y = y;
      updatePreviewImg();
    });
  }

  document.getElementById('ed-zoom')?.addEventListener('input', (e) => {
    d.posterCrop.zoom = Number(e.target.value);
    updatePreviewImg();
  });
  document.getElementById('ed-pan-x')?.addEventListener('input', (e) => {
    d.posterCrop.x = Number(e.target.value);
    updatePreviewImg();
  });
  document.getElementById('ed-pan-y')?.addEventListener('input', (e) => {
    d.posterCrop.y = Number(e.target.value);
    updatePreviewImg();
  });
  document.getElementById('ed-hd-sharpen')?.addEventListener('change', (e) => {
    d.hdSharpen = e.target.checked;
    updatePreviewImg();
  });
  document.getElementById('ed-theme-grade')?.addEventListener('change', (e) => {
    d.themeGrade = e.target.checked;
    updatePreviewImg();
  });

  document.getElementById('ed-poster-url')?.addEventListener('change', (e) => {
    syncEditorInputsToDraft();
    d.posterUrl = upgradePosterUrlToHD(e.target.value);
    renderModal();
  });

  document.getElementById('ed-poster-file')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    syncEditorInputsToDraft();
    const reader = new FileReader();
    reader.onload = () => {
      d.posterUrl = String(reader.result || '');
      renderModal();
    };
    reader.readAsDataURL(file);
  });
}

function syncEditorInputsToDraft() {
  const d = ui.editorDraft;
  if (!d) return;
  const val = (id) => document.getElementById(id)?.value;
  if (val('ed-title') !== undefined) d.title = val('ed-title').trim();
  if (val('ed-subtab') !== undefined) d.subTabId = val('ed-subtab');
  if (val('ed-source-url') !== undefined) {
    d.sourceUrl = val('ed-source-url').trim();
    const urlCheck = detectDirectUrl(d.sourceUrl);
    d.isYouTube = Boolean(urlCheck?.isYouTube);
    d.isPlaylist = Boolean(urlCheck?.isPlaylist);
  }
  if (val('ed-poster-url') !== undefined) {
    d.posterUrl = upgradePosterUrlToHD(val('ed-poster-url'));
  }
}

function saveEditorModal() {
  syncEditorInputsToDraft();
  const d = ui.editorDraft;
  if (!d || !d.title) {
    showToast('Please enter a title.');
    return;
  }
  if ((d.listMode || ui.listMode) === 'finished' && Array.isArray(d.customGenres)) {
    d.genres = [];
  }
  if (ui.editorEditingId && ui.editorEditingEntryId && ui.editorTransferringToFinished) {
    const parent = store.getItem(ui.editorEditingId);
    if (parent) {
      const origEntry = (parent.franchiseEntries || []).find(e => e.id === ui.editorEditingEntryId);
      const movedEntry = {
        ...(origEntry || {}),
        ...d,
        id: origEntry?.id || ui.editorEditingEntryId
      };
      // Remove parent-only fields that shouldn't pollute child entry
      delete movedEntry.listMode;
      delete movedEntry.tabId;
      delete movedEntry.subTabId;
      delete movedEntry.franchiseEntries;
      delete movedEntry.posterCandidates;

      const existingFinishedFranchise = findMatchingFinishedFranchise(parent);
      if (existingFinishedFranchise) {
        const curEntries = Array.isArray(existingFinishedFranchise.franchiseEntries)
          ? [...existingFinishedFranchise.franchiseEntries]
          : [];
        const dupIdx = curEntries.findIndex(e => e.id === movedEntry.id || isSameTitleRecord(movedEntry, e));
        if (dupIdx >= 0) curEntries[dupIdx] = { ...curEntries[dupIdx], ...movedEntry, id: curEntries[dupIdx].id };
        else curEntries.push(movedEntry);
        store.updateItem(existingFinishedFranchise.id, { franchiseEntries: curEntries });
        showToast(`Moved "${movedEntry.title}" to finished → ${existingFinishedFranchise.title}`);
      } else {
        const clonedFranchise = {
          ...JSON.parse(JSON.stringify(parent)),
          listMode: 'finished',
          franchiseEntries: [movedEntry]
        };
        delete clonedFranchise.id;
        delete clonedFranchise.createdAt;
        delete clonedFranchise.updatedAt;
        store.addItem(clonedFranchise);
        showToast(`Created "${parent.title}" in finished with "${movedEntry.title}"`);
      }

      // Remove moved entry from the finish parent franchise (and clean up parent if now empty)
      const remaining = (parent.franchiseEntries || []).filter(e => e.id !== ui.editorEditingEntryId);
      if (remaining.length === 0) {
        store.deleteItem(parent.id);
      } else {
        store.updateItem(parent.id, { franchiseEntries: remaining });
      }
    }
  } else if (ui.editorEditingId && ui.editorEditingEntryId) {
    const parent = store.getItem(ui.editorEditingId);
    if (parent) {
      const nextEntries = (parent.franchiseEntries || []).map(e =>
        e.id === ui.editorEditingEntryId ? { ...e, ...d, id: e.id } : e
      );
      store.updateItem(parent.id, { franchiseEntries: nextEntries });
      showToast(`Updated "${d.title}"`);
    }
  } else if (ui.editorEditingId) {
    const existingItem = store.getItem(ui.editorEditingId);
    if (ui.editorTransferringToFinished && existingItem && (existingItem.mediaType === 'franchise' || existingItem.tabId === 'franchise')) {
      const matchingFinished = findMatchingFinishedFranchise(existingItem);
      if (matchingFinished) {
        const mergedEntries = [...(matchingFinished.franchiseEntries || [])];
        for (const en of (d.franchiseEntries || existingItem.franchiseEntries || [])) {
          const exists = mergedEntries.some(e => e.id === en.id || isSameTitleRecord(en, e));
          if (!exists) mergedEntries.push(en);
        }
        store.updateItem(matchingFinished.id, {
          ...d,
          id: matchingFinished.id,
          listMode: 'finished',
          franchiseEntries: mergedEntries
        });
        store.deleteItem(existingItem.id);
        showToast(`Merged "${d.title}" into finished`);
      } else {
        store.updateItem(ui.editorEditingId, d);
        showToast(`Moved "${d.title}" to finished`);
      }
    } else {
      store.updateItem(ui.editorEditingId, d);
      showToast(ui.editorTransferringToFinished ? `Moved "${d.title}" to finished` : `Updated "${d.title}"`);
    }
  } else {
    const dup = findExistingLibraryMatch(d);
    if (dup) {
      const where = dup.inFranchise ? `"${dup.item.title}" (${dup.listMode})` : dup.listMode;
      showToast(`"${d.title}" is already added in ${where}`);
      return;
    }
    store.addItem(d);
    const tab = store.getTab(d.tabId);
    showToast(`Added "${d.title}" to ${tab?.name || 'Watchlist'} (${d.listMode || ui.listMode})`);
  }
  closeModal();
  renderStage();
  updateSearchPanelsOnly();
}

// ==========================================================================
// Settings Modal (Versions, Tabs + Sub-Tabs, Keyboard, APIs, Import/Export)
// ==========================================================================
function openSettingsModal(section = 'versions') {
  ui.modal = 'settings';
  ui.settingsSection = section;
  renderModal();
}

function renderSettingsModalHtml() {
  const { tabs, settings } = store.getState();
  const sec = ui.settingsSection;

  const navItems = [
    { id: 'versions', label: 'Versions & Motion' },
    { id: 'tabs',     label: 'Tabs & Sub-Tabs' },
    { id: 'genres',   label: 'Genres (finished)' },
    { id: 'ratings',  label: 'Ratings (finished)' },
    { id: 'csv',      label: 'Import CSV' },
    { id: 'keyboard', label: 'Keyboard' },
    { id: 'apis',     label: 'APIs' },
    { id: 'data',     label: 'Backup / Reset' }
  ];

  let bodyHtml = '';

  if (sec === 'versions') {
    bodyHtml = `
      <div class="settings-card">
        <label class="label">UI Version Switcher</label>
        <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:8px;">
          ${['v1', 'v2', 'v3', 'v4'].map((v, idx) => `
            <button class="btn ${settings.uiVersion === v ? 'btn-primary' : ''}" data-action="set-ui-version" data-version="${v}">
              Version ${idx + 1} ${idx === 0 ? '(Foundation)' : idx === 1 ? '(Cinema Glow)' : idx === 2 ? '(Light)' : '(Custom Slot)'}
            </button>
          `).join('')}
        </div>
      </div>

      <div class="settings-card">
        <label class="label">Page &amp; Tab Transition Preset</label>
        <div class="chip-group">
          ${[
            { id: 'fade-slide', label: 'Fade Slide' },
            { id: 'zoom-morph', label: 'Zoom Morph' },
            { id: 'curtain', label: 'Curtain Wipe' },
            { id: 'none', label: 'Instant (None)' }
          ].map(p => `
            <button class="chip ${settings.transitionPreset === p.id ? 'active' : ''}" data-action="set-transition-preset" data-preset="${p.id}">
              ${p.label}
            </button>
          `).join('')}
        </div>
      </div>

      <div class="settings-card">
        <label class="label">Poster Card Size</label>
        <div class="chip-group">
          ${['small', 'medium', 'large'].map(sz => `
            <button class="chip ${settings.cardSize === sz ? 'active' : ''}" data-action="set-card-size" data-size="${sz}">
              ${sz.charAt(0).toUpperCase() + sz.slice(1)}
            </button>
          `).join('')}
        </div>
      </div>
    `;
  } else if (sec === 'tabs') {
    bodyHtml = `
      <div class="settings-card">
        <label class="label">Create New Tab</label>
        <div class="field">
          <input id="new-tab-name" class="input" placeholder="Tab name (e.g. Anime, Short Films, Research...)" />
        </div>
        <div class="field-row">
          <div class="field" style="margin-bottom:0;">
            <label class="label">Sub-Tabs Option</label>
            <select id="new-tab-submode" class="select">
              <option value="without">Without sub-tabs (standard)</option>
              <option value="with">With sub-tabs / groups (like Intellect)</option>
            </select>
          </div>
          <div class="field" style="margin-bottom:0;">
            <label class="label">Card Format</label>
            <select id="new-tab-type" class="select">
              <option value="media">Poster + Auto-Extracted Details (Movies/Shows/Docs)</option>
              <option value="book">Book Cover + Book Details</option>
              <option value="franchise">Franchise Collection (Grouped Movies &amp; Shows)</option>
              <option value="comic">Comic Poster + YouTube Support</option>
              <option value="text">Text-Only Blocks (Intellect / Links)</option>
            </select>
          </div>
        </div>
        <div style="margin-top:12px;">
          <button class="btn btn-primary btn-sm" data-action="create-new-tab">+ Create Tab</button>
        </div>
      </div>

      <div class="settings-card">
        <label class="label">Manage Tabs &amp; Sub-Tabs</label>
        ${tabs.map((t, idx) => `
          <div class="tab-manage-row">
            <input class="input" style="flex:1;min-width:130px;padding:6px 10px;" value="${esc(t.name)}" data-action="rename-tab-input" data-tab-id="${esc(t.id)}" />
            <span class="source-tag">${t.hasSubTabs ? 'sub-tabs' : 'flat'}</span>
            <button class="btn btn-sm" data-action="move-tab" data-tab-id="${esc(t.id)}" data-dir="-1" ${idx === 0 ? 'disabled' : ''}>↑</button>
            <button class="btn btn-sm" data-action="move-tab" data-tab-id="${esc(t.id)}" data-dir="1" ${idx === tabs.length - 1 ? 'disabled' : ''}>↓</button>
            ${tabs.length > 1 ? `<button class="btn btn-danger btn-sm" data-action="confirm-delete-tab" data-tab-id="${esc(t.id)}">Delete</button>` : ''}

            ${t.hasSubTabs ? `
              <div class="subtab-manage-box">
                <span style="font-size:11.5px;color:var(--text-dim);">Sub-tabs:</span>
                ${t.subTabs.map(st => `
                  <span class="subtab-manage-chip">
                    <span>${esc(st.name)}</span>
                    ${t.subTabs.length > 1 ? `
                      <button
                        title="Delete sub-tab"
                        style="color:var(--text-dim);font-size:11px;"
                        data-action="delete-subtab-by-id"
                        data-tab-id="${esc(t.id)}"
                        data-subtab-id="${esc(st.id)}"
                      >✕</button>
                    ` : ''}
                  </span>
                `).join('')}
                <button class="btn btn-sm" style="padding:3px 8px;font-size:11.5px;" data-action="create-subtab-for-tab" data-tab-id="${esc(t.id)}">+ Add Sub-Tab</button>
              </div>
            ` : ''}
          </div>
        `).join('')}
      </div>
    `;
  } else if (sec === 'genres') {
    const customGenres = settings.customGenres || [];
    bodyHtml = `
      <div class="settings-card">
        <label class="label">Add Custom Genre Card (used in finished mode)</label>
        <div style="display:flex;gap:8px;">
          <input id="new-custom-genre-input" class="input" placeholder="e.g. Cyberpunk, Feel Good, Slow Burn..." />
          <button class="btn btn-primary btn-sm" data-action="add-custom-genre">+ Add Genre</button>
        </div>
      </div>

      <div class="settings-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;">
          <label class="label" style="margin:0;">Saved Genre Cards (${customGenres.length})</label>
          <button class="btn btn-sm" data-action="reset-custom-genres">Reset Notion Defaults</button>
        </div>
        <div class="genre-cards-wrap" style="max-height:300px;">
          ${customGenres.map(g => `
            <span class="genre-card-chip">
              <span>${esc(g)}</span>
              <button type="button" class="genre-del-x" data-action="remove-custom-genre" data-genre="${esc(g)}" title="Remove genre card">✕</button>
            </span>
          `).join('')}
        </div>
      </div>
    `;
  } else if (sec === 'ratings') {
    const rs = settings.ratingSystem || { name: 'Tier Rating', tiers: [] };
    const tiers = getRatingTiers(rs);
    bodyHtml = `
      <div class="settings-card">
        <label class="label">Rating System Name (finished mode only)</label>
        <div style="display:flex;gap:8px;">
          <input id="rating-system-name-input" class="input" value="${esc(rs.name || 'Tier Rating')}" />
          <button class="btn btn-sm" data-action="save-rating-system-name">Save Name</button>
        </div>
        <p style="font-size:12px;color:var(--text-dim);margin:8px 0 0;">Ordered from highest rank (top) to lowest (bottom). You can add, remove, or reorder tiers anytime.</p>
      </div>

      <div class="settings-card">
        <label class="label">Add New Rating Tier</label>
        <div style="display:flex;gap:8px;align-items:center;">
          <input id="new-rating-tier-label" class="input" placeholder="Tier label (e.g. Masterpiece, 10/10, Rewatch)..." />
          <input id="new-rating-tier-color" type="color" value="#a855f7" style="width:42px;height:36px;border:1px solid var(--border);border-radius:6px;background:var(--surface);cursor:pointer;" />
          <button class="btn btn-primary btn-sm" data-action="add-rating-tier">+ Add Tier</button>
        </div>
      </div>

      <div class="settings-card">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
          <label class="label" style="margin:0;">Active Tiers (Highest → Lowest)</label>
          <button class="btn btn-sm" data-action="reset-rating-system">Reset to LTL &gt; Cinema &gt; Go for it</button>
        </div>
        ${tiers.map((t, idx) => `
          <div class="tab-manage-row" style="align-items:center;">
            <span style="width:12px;height:12px;border-radius:50%;background:${esc(t.color || '#e11d48')};display:inline-block;flex-shrink:0;"></span>
            <strong style="flex:1;font-size:13.5px;">${esc(t.label)}</strong>
            <span class="source-tag">Rank #${idx + 1}</span>
            <button class="btn btn-sm" data-action="move-rating-tier" data-tier-id="${esc(t.id)}" data-dir="-1" ${idx === 0 ? 'disabled' : ''}>↑</button>
            <button class="btn btn-sm" data-action="move-rating-tier" data-tier-id="${esc(t.id)}" data-dir="1" ${idx === tiers.length - 1 ? 'disabled' : ''}>↓</button>
            ${tiers.length > 1 ? `<button class="btn btn-danger btn-sm" data-action="remove-rating-tier" data-tier-id="${esc(t.id)}">Remove</button>` : ''}
          </div>
        `).join('')}
      </div>
    `;
  } else if (sec === 'csv') {
    const sess = ui.csvSession;
    const pct = ui.csvProgress.total > 0 ? Math.round((ui.csvProgress.done / ui.csvProgress.total) * 100) : 0;
    const enabledFileIds = new Set((sess?.files || []).filter(f => f.enabled).map(f => f.fileId));
    const includedRows = sess ? sess.rows.filter(r => r.include && enabledFileIds.has(r.fileId)) : [];
    const includedCount = includedRows.length;
    const dupCount = (sess?.files || []).filter(f => f.isDuplicate).length;

    bodyHtml = `
      <div class="settings-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
          <label class="label" style="margin:0;">Import Target List</label>
          <div class="order-mode-toggle">
            <button type="button" class="order-mode-btn ${ui.csvTargetMode === 'finished' ? 'active' : ''}" data-action="set-csv-target-mode" data-mode="finished">finished (Watched)</button>
            <button type="button" class="order-mode-btn ${ui.csvTargetMode === 'finish' ? 'active' : ''}" data-action="set-csv-target-mode" data-mode="finish">finish (Watchlist)</button>
          </div>
        </div>

        <label id="csv-dropzone" class="csv-dropzone" for="csv-multi-file-input">
          <strong style="font-size:14px;">Drop one or multiple Notion CSV files here</strong>
          <span style="font-size:12px;color:var(--text-muted);">or click to select multiple CSVs — auto-routes Movies, Shows, Docs, Anime &amp; Franchises (keeps all rows, ignores Watch checkbox, auto-skips duplicate Notion exports)</span>
          <input id="csv-multi-file-input" type="file" accept=".csv,text/csv" multiple class="hidden" data-csv-target="auto" />
        </label>

        <div style="margin-top:12px;">
          <label class="label">Or Override &amp; Import Directly Into a Specific Tab</label>
          <div class="csv-import-grid">
            <label class="btn btn-sm" style="margin:0;">Movies CSV<input type="file" accept=".csv,text/csv" multiple class="hidden" data-csv-target="movies" /></label>
            <label class="btn btn-sm" style="margin:0;">Shows CSV<input type="file" accept=".csv,text/csv" multiple class="hidden" data-csv-target="shows" /></label>
            <label class="btn btn-sm" style="margin:0;">Docs CSV<input type="file" accept=".csv,text/csv" multiple class="hidden" data-csv-target="documentaries" /></label>
            <label class="btn btn-sm" style="margin:0;">Anime CSV<input type="file" accept=".csv,text/csv" multiple class="hidden" data-csv-target="anime" /></label>
            <label class="btn btn-sm" style="margin:0;">Franchise CSV<input type="file" accept=".csv,text/csv" multiple class="hidden" data-csv-target="franchise" /></label>
          </div>
        </div>
      </div>

      ${sess ? `
        <div class="settings-card">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
            <div>
              <strong style="font-size:13.5px;">Analyzed ${sess.files.length} ${sess.files.length === 1 ? 'file' : 'files'} · ${includedCount} items ready</strong>
              ${dupCount > 0 ? ` <span class="source-tag">${dupCount} duplicate skipped</span>` : ''}
              ${sess.newGenres.length > 0 ? ` <span class="source-tag">+${sess.newGenres.length} new genres</span>` : ''}
            </div>
            <button class="btn btn-sm" data-action="clear-csv-session">Clear All</button>
          </div>

          <div class="csv-file-list">
            ${sess.files.map(f => `
              <div class="csv-file-card ${f.isDuplicate ? 'is-duplicate' : ''}">
                <input type="checkbox" ${f.enabled ? 'checked' : ''} data-action="toggle-csv-file" data-file-id="${esc(f.fileId)}" />
                <div style="flex:1;min-width:140px;">
                  <div style="font-weight:600;word-break:break-word;">${esc(f.fileName)}</div>
                  <div style="font-size:11.5px;color:var(--text-muted);">
                    ${f.rows.length} rows
                    ${f.isDuplicate ? ` · <span style="color:#fbbf24;">Duplicate of ${esc(f.duplicateOf)}</span>` : ''}
                  </div>
                </div>
                <select class="select" style="width:auto;padding:4px 8px;font-size:12px;" data-csv-file-target="${esc(f.fileId)}">
                  <option value="master" ${f.importTarget === 'master' ? 'selected' : ''}>Auto-Route (Master)</option>
                  <option value="franchise" ${f.importTarget === 'franchise' ? 'selected' : ''}>Franchise (Ordered)</option>
                  <option value="movies" ${f.importTarget === 'movies' ? 'selected' : ''}>Movies</option>
                  <option value="shows" ${f.importTarget === 'shows' ? 'selected' : ''}>Shows</option>
                  <option value="documentaries" ${f.importTarget === 'documentaries' ? 'selected' : ''}>Documentaries</option>
                  <option value="anime" ${f.importTarget === 'anime' ? 'selected' : ''}>Anime</option>
                </select>
                ${f.importTarget === 'franchise' ? `
                  <input class="input" style="width:155px;padding:4px 8px;font-size:12px;" placeholder="Franchise Name..." value="${esc(f.franchiseName)}" data-csv-file-franchise="${esc(f.fileId)}" />
                ` : ''}
              </div>
            `).join('')}
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
            ${!ui.csvMatching ? `
              <button class="btn btn-primary btn-sm" data-action="run-csv-batch-match" ${includedCount === 0 ? 'disabled' : ''}>Fetch Posters &amp; Metadata (${includedCount})</button>
              <button class="btn btn-sm" data-action="commit-csv-import" ${includedCount === 0 ? 'disabled' : ''}>Commit Import (${includedCount})</button>
            ` : `
              <button class="btn btn-danger btn-sm" data-action="cancel-csv-batch-match">Stop Fetching (${ui.csvProgress.done}/${ui.csvProgress.total})</button>
            `}
          </div>

          ${ui.csvMatching || ui.csvProgress.total > 0 ? `
            <div class="csv-progress-bar"><div class="csv-progress-fill" style="width:${pct}%;"></div></div>
          ` : ''}

          <div class="csv-review-table-wrap">
            ${sess.rows.map((r, idx) => {
              if (!enabledFileIds.has(r.fileId)) return '';
              const parentFile = sess.files.find(f => f.fileId === r.fileId);
              const poster = r.matchedData?.posterUrl || '';
              const routeBadge = parentFile?.importTarget === 'franchise'
                ? `${parentFile.franchiseName || 'Franchise'} · ${r.entryType}`
                : r.targetTabId;
              return `
                <div class="csv-review-row">
                  <input type="checkbox" ${r.include ? 'checked' : ''} data-action="toggle-csv-row" data-idx="${idx}" />
                  ${poster
                    ? `<img src="${esc(poster)}" alt="" style="width:32px;height:46px;object-fit:cover;border-radius:4px;border:1px solid var(--border);" />`
                    : `<div style="width:32px;height:46px;border-radius:4px;background:var(--surface-2);border:1px solid var(--border);display:flex;align-items:center;justify-content:center;font-size:10px;color:var(--text-dim);">${r.orderIndex}</div>`
                  }
                  <div style="min-width:0;">
                    <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(r.title)}</div>
                    <div style="font-size:11.5px;color:var(--text-muted);display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;">
                      <span class="source-tag">${esc(routeBadge)}</span>
                      ${r.rawLvl ? `<span class="source-tag">${esc(r.rawLvl)}</span>` : ''}
                      ${r.originalLanguage ? `<span>${esc(r.originalLanguage)}</span>` : ''}
                      ${r.customGenres.length ? `<span>· ${esc(r.customGenres.slice(0, 3).join(', '))}${r.customGenres.length > 3 ? '…' : ''}</span>` : ''}
                    </div>
                    ${r.candidates.length > 1 ? `
                      <select class="select" style="margin-top:5px;padding:3px 7px;font-size:11.5px;" data-csv-cand-idx="${idx}">
                        ${r.candidates.map((c, ci) => `<option value="${ci}" ${ci === r.selectedCandidateIdx ? 'selected' : ''}>${esc(c.title)} ${c.year ? `(${esc(c.year)})` : ''} — ${esc(c.sourceProvider)}</option>`).join('')}
                      </select>
                    ` : ''}
                  </div>
                  <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
                    <span class="csv-conf-badge csv-conf-${esc(r.matchStatus)}">${esc(r.matchStatus)}</span>
                    <button type="button" class="meta-mini-btn" data-action="edit-csv-row-poster" data-idx="${idx}" title="Paste or edit poster URL">Poster</button>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      ` : ''}
    `;
  } else if (sec === 'keyboard') {
    bodyHtml = `
      <div class="settings-card">
        <label style="display:flex;align-items:center;justify-content:space-between;cursor:pointer;">
          <span><strong>Quick-Jump Tab Typing</strong><br/><span style="font-size:12.5px;color:var(--text-muted);">Landing page only: type starting letter(s) of any tab, then press Enter to jump</span></span>
          <input id="set-quickjump" type="checkbox" ${settings.quickJumpEnabled ? 'checked' : ''} />
        </label>
      </div>
      <div class="settings-card" style="font-size:13px;color:var(--text-muted);display:flex;flex-direction:column;gap:8px;">
        <div><code class="source-tag">a–z</code> Highlight tab matching typed prefix (repeats cycle same letter)</div>
        <div><code class="source-tag">Enter</code> Open highlighted tab</div>
        <div><code class="source-tag">← / →</code> Nudge highlighted tab selection</div>
        <div><code class="source-tag">/</code> Focus Landing Page universal search bar</div>
        <div><code class="source-tag">Esc</code> Close modal, clear quick-jump, or return to Home from any tab</div>
      </div>
    `;
  } else if (sec === 'apis') {
    bodyHtml = `
      <div class="settings-card" style="font-size:12.5px;color:var(--text-muted);">
        <strong style="color:var(--text);">Always Active (Keyless):</strong> iTunes (Movies, TV, Music), TVMaze (Shows + Cast Photos), Google Books, Open Library, Jikan (Anime &amp; Manga), Wikipedia + Wikidata (Language, Description, Cast Photos), YouTube Link &amp; Playlist Parser.
      </div>
      <div class="settings-card">
        <div class="field-row">
          <div class="field">
            <label class="label">TMDB API Key (Best for Cast Photos, Original Language &amp; OTT Icons)</label>
            <input id="api-tmdb" class="input" placeholder="Paste TMDB v3 API key..." value="${esc(settings.apis.tmdbKey)}" />
          </div>
          <div class="field">
            <label class="label">OTT Region Code</label>
            <select id="api-region" class="select">
              ${['IN', 'US', 'GB', 'CA', 'AU', 'JP', 'KR', 'DE', 'FR'].map(r => `
                <option value="${r}" ${settings.region === r ? 'selected' : ''}>${r}</option>
              `).join('')}
            </select>
          </div>
        </div>
        <div class="field">
          <label class="label">OMDb API Key (optional)</label>
          <input id="api-omdb" class="input" placeholder="Paste OMDb API key..." value="${esc(settings.apis.omdbKey)}" />
        </div>
        <div class="field-row">
          <div class="field">
            <label class="label">Google Custom Search API Key (optional)</label>
            <input id="api-gcse-key" class="input" placeholder="Google CSE API Key..." value="${esc(settings.apis.googleCseKey)}" />
          </div>
          <div class="field">
            <label class="label">Google Search Engine ID (CX)</label>
            <input id="api-gcse-cx" class="input" placeholder="CX ID..." value="${esc(settings.apis.googleCseCx)}" />
          </div>
        </div>
        <div class="field">
          <label class="label">Google Books API Key (optional)</label>
          <input id="api-gbooks" class="input" placeholder="Optional Google Books API key..." value="${esc(settings.apis.googleBooksKey)}" />
        </div>
        <button class="btn btn-primary btn-sm" data-action="save-apis">Save API Configuration</button>
      </div>

      <div class="settings-card">
        <label class="label">Bulk Metadata Refresh (All Saved Items &amp; Franchise Entries)</label>
        <p style="font-size:12.5px;color:var(--text-muted);margin:0 0 10px;">
          Re-fetches posters (if missing), cast with photos, runtime, seasons/episodes, OTT icons, language, and descriptions across both <strong>finish</strong> and <strong>finished</strong> without overwriting your ratings or custom genres.
        </p>
        ${(() => {
          const allItems = store.getState().items;
          const totalTargets = allItems.reduce((acc, it) => {
            if (it.mediaType === 'text' || it.isYouTube) return acc;
            const childCount = Array.isArray(it.franchiseEntries) ? it.franchiseEntries.length : 0;
            return acc + 1 + childCount;
          }, 0);
          const pct = ui.bulkRefreshProgress.total > 0
            ? Math.round((ui.bulkRefreshProgress.done / ui.bulkRefreshProgress.total) * 100)
            : 0;
          return `
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
              ${!ui.bulkRefreshing ? `
                <button class="btn btn-primary btn-sm" data-action="refresh-all-items-api" ${totalTargets === 0 ? 'disabled' : ''}>
                  ↻ Refresh All Items from API (${totalTargets})
                </button>
              ` : `
                <button class="btn btn-danger btn-sm" data-action="stop-refresh-all-api">
                  Stop Refresh (${ui.bulkRefreshProgress.done}/${ui.bulkRefreshProgress.total})
                </button>
              `}
              ${ui.bulkRefreshing && ui.bulkRefreshProgress.currentTitle ? `
                <span style="font-size:12px;color:var(--text-muted);">Updating: ${esc(ui.bulkRefreshProgress.currentTitle)}</span>
              ` : ''}
            </div>
            ${ui.bulkRefreshing || ui.bulkRefreshProgress.total > 0 ? `
              <div class="csv-progress-bar" style="margin-top:10px;"><div class="csv-progress-fill" style="width:${pct}%;"></div></div>
            ` : ''}
          `;
        })()}
      </div>
    `;
  } else if (sec === 'data') {
    bodyHtml = `
      <div class="settings-card" style="display:flex;flex-wrap:wrap;gap:10px;">
        <button class="btn btn-primary btn-sm" data-action="export-json">Export JSON Backup</button>
        <label class="btn btn-sm" style="margin:0;">
          Import JSON (Replace)
          <input id="import-json-replace" type="file" accept="application/json" class="hidden" />
        </label>
        <label class="btn btn-sm" style="margin:0;">
          Import JSON (Merge)
          <input id="import-json-merge" type="file" accept="application/json" class="hidden" />
        </label>
        <button class="btn btn-sm" data-action="download-html">Download index.html</button>
      </div>
      <div class="settings-card">
        <label class="label">Danger Zone</label>
        <button class="btn btn-danger btn-sm" data-action="confirm-reset-all">Reset All Watchlist Data</button>
      </div>
    `;
  }

  return `
    <div class="modal-backdrop" data-action="close-modal-backdrop">
      <div class="modal-card wide">
        <div class="modal-header">
          <h2 class="modal-title">Settings</h2>
          <button class="btn btn-sm" data-action="close-modal">✕ Close</button>
        </div>
        <div class="modal-body">
          <div class="settings-layout">
            <div class="settings-nav">
              ${navItems.map(n => `
                <button class="settings-nav-btn ${sec === n.id ? 'active' : ''}" data-action="switch-settings-sec" data-section="${n.id}">
                  ${n.label}
                </button>
              `).join('')}
            </div>
            <div>${bodyHtml}</div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function bindSettingsLiveEvents() {
  document.getElementById('set-quickjump')?.addEventListener('change', (e) => {
    store.updateSettings({ quickJumpEnabled: e.target.checked });
    showToast(`Quick-jump ${e.target.checked ? 'enabled' : 'disabled'}`);
  });

  document.querySelectorAll('[data-action="rename-tab-input"]').forEach(inp => {
    inp.addEventListener('change', (e) => {
      store.renameTab(e.target.dataset.tabId, e.target.value);
      renderStage();
      showToast('Tab renamed');
    });
  });

  const handleImport = (mode) => (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        store.importJSON(String(reader.result || ''), mode);
        applyVisualSettings();
        renderStage();
        renderModal();
        showToast(`Imported backup (${mode})`);
      } catch {
        showToast('Invalid JSON backup file');
      }
    };
    reader.readAsText(file);
  };

  document.getElementById('import-json-replace')?.addEventListener('change', handleImport('replace'));
  document.getElementById('import-json-merge')?.addEventListener('change', handleImport('merge'));

  const ingestCsvFiles = async (fileList, forcedTarget = 'auto') => {
    const csvFiles = Array.from(fileList || []).filter(f => /\.csv$/i.test(f.name) || f.type.includes('csv') || f.type === 'text/plain');
    if (!csvFiles.length) {
      showToast('Please select or drop .csv files');
      return;
    }
    const readText = (f) => new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ name: f.name, text: String(reader.result || '') });
      reader.onerror = () => resolve({ name: f.name, text: '' });
      reader.readAsText(f);
    });
    const loaded = await Promise.all(csvFiles.map(readText));
    const { settings } = store.getState();
    const analyzed = analyzeMultipleNotionCsvFiles(loaded, {
      forcedTarget,
      listMode: ui.csvTargetMode,
      ratingSystem: settings.ratingSystem,
      existingGenres: settings.customGenres
    });
    if (!analyzed.files.length) {
      showToast(analyzed.errors[0] || 'Could not parse CSV files');
      return;
    }
    // If a session already exists, merge newly added files into it; otherwise start fresh
    if (ui.csvSession && ui.csvSession.files?.length) {
      const existingSigs = new Set(ui.csvSession.files.map(f => f.signature).filter(Boolean));
      for (const nf of analyzed.files) {
        if (nf.signature && existingSigs.has(nf.signature)) {
          nf.isDuplicate = true;
          nf.duplicateOf = ui.csvSession.files.find(ef => ef.signature === nf.signature)?.fileName || 'existing file';
          nf.enabled = false;
          nf.rows.forEach(r => { r.include = false; });
        } else if (nf.signature) {
          existingSigs.add(nf.signature);
        }
        ui.csvSession.files.push(nf);
        ui.csvSession.rows.push(...nf.rows);
      }
      const gSet = new Set(ui.csvSession.newGenres.map(g => g.toLowerCase()));
      for (const g of analyzed.newGenres) {
        if (!gSet.has(g.toLowerCase())) {
          ui.csvSession.newGenres.push(g);
          gSet.add(g.toLowerCase());
        }
      }
    } else {
      ui.csvSession = analyzed;
    }
    ui.csvProgress = { done: 0, total: 0 };
    renderModal();
    const activeRows = ui.csvSession.files.filter(f => f.enabled).reduce((s, f) => s + f.rows.length, 0);
    const dups = ui.csvSession.files.filter(f => f.isDuplicate).length;
    showToast(`Analyzed ${ui.csvSession.files.length} file(s) · Auto-fetching posters & details for ${activeRows} rows...${dups ? ` (${dups} duplicate skipped)` : ''}`);
    runCsvBatchMatch();
  };

  document.querySelectorAll('input[data-csv-target]').forEach(inp => {
    inp.addEventListener('change', (e) => {
      if (e.target.files?.length) {
        ingestCsvFiles(e.target.files, e.target.dataset.csvTarget || 'auto');
        e.target.value = '';
      }
    });
  });

  const dropzone = document.getElementById('csv-dropzone');
  if (dropzone) {
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    });
    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('is-dragover');
    });
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
      if (e.dataTransfer?.files?.length) {
        ingestCsvFiles(e.dataTransfer.files, 'auto');
      }
    });
  }

  document.querySelectorAll('select[data-csv-file-target]').forEach(sel => {
    sel.addEventListener('change', (e) => {
      retargetCsvFileInSession(ui.csvSession, e.target.dataset.csvFileTarget, e.target.value);
      renderModal();
    });
  });

  document.querySelectorAll('input[data-csv-file-franchise]').forEach(inp => {
    inp.addEventListener('input', (e) => {
      const f = ui.csvSession?.files?.find(x => x.fileId === e.target.dataset.csvFileFranchise);
      if (f) f.franchiseName = e.target.value;
    });
  });

  document.querySelectorAll('select[data-csv-cand-idx]').forEach(sel => {
    sel.addEventListener('change', (e) => {
      const rowIdx = Number(e.target.dataset.csvCandIdx);
      const candIdx = Number(e.target.value);
      const row = ui.csvSession?.rows?.[rowIdx];
      if (row && row.candidates[candIdx]) {
        row.selectedCandidateIdx = candIdx;
        row.matchedData = row.candidates[candIdx];
        row.matchStatus = 'high';
        renderModal();
      }
    });
  });
}

// ==========================================================================
// In-Page Confirmation / Prompt Modal
// ==========================================================================
function openConfirmModal({ title, message, confirmLabel = 'Confirm', danger = false, inputPlaceholder = null, inputDefault = '', onConfirm }) {
  ui.modal = 'confirm';
  ui.confirmPayload = { title, message, confirmLabel, danger, inputPlaceholder, inputDefault, onConfirm };
  renderModal();
}

function renderConfirmModalHtml() {
  const c = ui.confirmPayload;
  if (!c) return '';
  return `
    <div class="modal-backdrop" data-action="close-modal-backdrop">
      <div class="modal-card" style="max-width:440px;">
        <div class="modal-header">
          <h2 class="modal-title">${esc(c.title)}</h2>
          <button class="btn btn-sm" data-action="close-modal">✕</button>
        </div>
        <div class="modal-body">
          ${c.message ? `<p style="margin:0 0 12px;color:var(--text-muted);font-size:14px;">${esc(c.message)}</p>` : ''}
          ${c.inputPlaceholder !== null ? `<input id="confirm-prompt-input" class="input" placeholder="${esc(c.inputPlaceholder)}" value="${esc(c.inputDefault)}" />` : ''}
        </div>
        <div class="modal-footer">
          <button class="btn btn-sm" data-action="close-modal">Cancel</button>
          <button class="btn btn-sm ${c.danger ? 'btn-danger' : 'btn-primary'}" data-action="execute-confirm">${esc(c.confirmLabel)}</button>
        </div>
      </div>
    </div>
  `;
}

// ==========================================================================
// Modal Dispatcher
// ==========================================================================
let lastRenderedModalKey = null;

function renderModal() {
  if (ui.cropCleanup) {
    ui.cropCleanup();
    ui.cropCleanup = null;
  }

  if (!ui.modal) {
    modalRoot.innerHTML = '';
    lastRenderedModalKey = null;
    return;
  }

  // Preserve scroll positions when re-rendering the same open modal (prevents jump-to-top)
  const modalKey = `${ui.modal}:${ui.settingsSection || ''}:${ui.detailItemId || ''}:${ui.detailEntryId || ''}:${ui.editorEditingId || ''}`;
  const shouldRestoreScroll = modalKey === lastRenderedModalKey;
  const savedScroll = shouldRestoreScroll ? {
    backdrop: modalRoot.querySelector('.modal-backdrop')?.scrollTop ?? 0,
    card: modalRoot.querySelector('.modal-card')?.scrollTop ?? 0,
    body: modalRoot.querySelector('.modal-body')?.scrollTop ?? 0,
    genres: modalRoot.querySelector('.genre-cards-wrap')?.scrollTop ?? 0,
    cast: modalRoot.querySelector('.cast-column')?.scrollTop ?? 0,
    csv: modalRoot.querySelector('.csv-review-table-wrap')?.scrollTop ?? 0
  } : null;

  if (ui.modal === 'detail') {
    modalRoot.innerHTML = renderDetailModalHtml();
    bindGenrePickerFilter('detail');
  } else if (ui.modal === 'editor') {
    modalRoot.innerHTML = renderEditorModalHtml();
    bindEditorLiveEvents();
    bindGenrePickerFilter('editor');
  } else if (ui.modal === 'settings') {
    modalRoot.innerHTML = renderSettingsModalHtml();
    bindSettingsLiveEvents();
  } else if (ui.modal === 'confirm') {
    modalRoot.innerHTML = renderConfirmModalHtml();
    document.getElementById('confirm-prompt-input')?.focus();
  }

  lastRenderedModalKey = modalKey;

  if (savedScroll) {
    const restore = () => {
      const bd = modalRoot.querySelector('.modal-backdrop');
      const mc = modalRoot.querySelector('.modal-card');
      const mb = modalRoot.querySelector('.modal-body');
      const gc = modalRoot.querySelector('.genre-cards-wrap');
      const cc = modalRoot.querySelector('.cast-column');
      const cv = modalRoot.querySelector('.csv-review-table-wrap');
      if (bd) bd.scrollTop = savedScroll.backdrop;
      if (mc) mc.scrollTop = savedScroll.card;
      if (mb) mb.scrollTop = savedScroll.body;
      if (gc) gc.scrollTop = savedScroll.genres;
      if (cc) cc.scrollTop = savedScroll.cast;
      if (cv) cv.scrollTop = savedScroll.csv;
    };
    restore();
    requestAnimationFrame(restore);
  }
}

function bindGenrePickerFilter(scope) {
  const inp = document.getElementById(`genre-picker-filter-${scope}`);
  if (!inp) return;
  inp.addEventListener('input', (e) => {
    ui.genrePickerSearch = e.target.value;
    const caret = e.target.selectionStart;
    renderModal();
    const nextInp = document.getElementById(`genre-picker-filter-${scope}`);
    if (nextInp) {
      nextInp.focus();
      try { nextInp.setSelectionRange(caret, caret); } catch {}
    }
  });
}

async function runCsvBatchMatch() {
  if (!ui.csvSession || ui.csvMatching) return;
  const { settings } = store.getState();
  const enabledIds = new Set((ui.csvSession.files || []).filter(f => f.enabled).map(f => f.fileId));
  const rows = ui.csvSession.rows;
  const targetIndices = rows.map((r, i) => (r.include && enabledIds.has(r.fileId) && r.matchStatus === 'pending' ? i : -1)).filter(i => i >= 0);
  const finalIndices = targetIndices.length
    ? targetIndices
    : rows.map((r, i) => (r.include && enabledIds.has(r.fileId) ? i : -1)).filter(i => i >= 0);
  if (!finalIndices.length) return;

  ui.csvMatching = true;
  ui.csvAbort = new AbortController();
  ui.csvProgress = { done: 0, total: finalIndices.length };
  if (ui.modal === 'settings' && ui.settingsSection === 'csv') renderModal();

  const CONCURRENCY = 3;
  let cursor = 0;
  const worker = async () => {
    while (cursor < finalIndices.length) {
      if (ui.csvAbort.signal.aborted) break;
      const idx = finalIndices[cursor++];
      const updated = await matchCsvRowWithApis(rows[idx], {
        apis: settings.apis,
        region: settings.region,
        signal: ui.csvAbort.signal
      });
      if (ui.csvSession && ui.csvSession.rows[idx]) {
        Object.assign(ui.csvSession.rows[idx], updated);
      }
      ui.csvProgress.done++;
      if (ui.modal === 'settings' && ui.settingsSection === 'csv') {
        renderModal();
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, finalIndices.length) }, worker));
  } catch {
    // Ignore abort errors
  } finally {
    ui.csvMatching = false;
    if (ui.modal === 'settings' && ui.settingsSection === 'csv') renderModal();
    showToast('Poster & metadata matching complete');
  }
}

async function runBulkRefreshAllItems() {
  if (ui.bulkRefreshing) return;
  const { items, settings } = store.getState();

  // Build flat queue of standalone items + franchise child entries
  const tasks = [];
  for (const it of items) {
    if (it.mediaType === 'text' || it.isYouTube) continue;
    tasks.push({ itemId: it.id, entryId: null, title: it.title });
    if (Array.isArray(it.franchiseEntries) && it.franchiseEntries.length) {
      for (const en of it.franchiseEntries) {
        tasks.push({ itemId: it.id, entryId: en.id, title: en.title });
      }
    }
  }
  if (!tasks.length) {
    showToast('No items to refresh yet');
    return;
  }

  ui.bulkRefreshing = true;
  ui.bulkRefreshStop = false;
  ui.bulkRefreshProgress = { done: 0, total: tasks.length, currentTitle: '' };
  if (ui.modal === 'settings' && ui.settingsSection === 'apis') renderModal();

  const CONCURRENCY = 3;
  let cursor = 0;

  const worker = async () => {
    while (cursor < tasks.length) {
      if (ui.bulkRefreshStop) break;
      const task = tasks[cursor++];
      const parent = store.getItem(task.itemId);
      if (!parent) {
        ui.bulkRefreshProgress.done++;
        continue;
      }
      const targetRec = task.entryId
        ? (parent.franchiseEntries || []).find(e => e.id === task.entryId)
        : parent;
      if (!targetRec) {
        ui.bulkRefreshProgress.done++;
        continue;
      }

      ui.bulkRefreshProgress.currentTitle = targetRec.title;
      if (ui.modal === 'settings' && ui.settingsSection === 'apis') renderModal();

      try {
        // If poster is missing, also try a quick parallel search first to grab an HD poster & API IDs
        let seedRec = { ...targetRec };
        if (!seedRec.posterUrl || (!seedRec.tmdbId && !seedRec.tvmazeId && !seedRec.imdbId)) {
          const { results } = await runParallelSearch(seedRec.title, {
            filter: seedRec.mediaType === 'book' ? 'books' : seedRec.mediaType === 'comic' ? 'comics' : 'media',
            apis: settings.apis,
            region: settings.region
          });
          const hit = results?.[0];
          if (hit) {
            if (!seedRec.posterUrl && hit.posterUrl) seedRec.posterUrl = upgradePosterUrlToHD(hit.posterUrl);
            if (!seedRec.tmdbId && hit.tmdbId) { seedRec.tmdbId = hit.tmdbId; seedRec.tmdbType = hit.tmdbType; }
            if (!seedRec.tvmazeId && hit.tvmazeId) seedRec.tvmazeId = hit.tvmazeId;
            if (!seedRec.imdbId && hit.imdbId) seedRec.imdbId = hit.imdbId;
            if (!seedRec.year && hit.year) seedRec.year = hit.year;
          }
        }

        const enriched = await enrichItemDetails(seedRec, { apis: settings.apis, region: settings.region });
        const patch = {
          posterUrl: targetRec.posterUrl || seedRec.posterUrl || '',
          year: targetRec.year || seedRec.year || '',
          description: enriched.description || targetRec.description,
          originalLanguage: targetRec.originalLanguage || enriched.originalLanguage || '',
          runtime: enriched.runtime || targetRec.runtime || null,
          episodeRuntime: enriched.episodeRuntime || targetRec.episodeRuntime || null,
          seasons: enriched.seasons || targetRec.seasons || null,
          episodes: enriched.episodes || targetRec.episodes || null,
          cast: enriched.cast?.length ? enriched.cast : targetRec.cast,
          ottPlatforms: enriched.ottPlatforms?.length ? enriched.ottPlatforms : targetRec.ottPlatforms,
          tmdbId: enriched.tmdbId || targetRec.tmdbId || null,
          tmdbType: enriched.tmdbType || targetRec.tmdbType || null,
          tvmazeId: seedRec.tvmazeId || targetRec.tvmazeId || null,
          imdbId: seedRec.imdbId || targetRec.imdbId || null
        };
        // Only fill genres if none exist yet (never overwrite user-curated genres in finished mode)
        if (!(targetRec.genres?.length) && !(targetRec.customGenres?.length) && enriched.genres?.length) {
          patch.genres = enriched.genres;
        }

        if (task.entryId) {
          const latestParent = store.getItem(task.itemId);
          if (latestParent) {
            const nextEntries = (latestParent.franchiseEntries || []).map(e =>
              e.id === task.entryId ? { ...e, ...patch } : e
            );
            store.updateItem(latestParent.id, { franchiseEntries: nextEntries });
          }
        } else {
          store.updateItem(task.itemId, patch);
        }
      } catch {
        // Skip failed item gracefully and continue batch
      }

      ui.bulkRefreshProgress.done++;
      if (ui.modal === 'settings' && ui.settingsSection === 'apis') renderModal();
    }
  };

  try {
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tasks.length) }, worker));
  } finally {
    const stopped = ui.bulkRefreshStop;
    ui.bulkRefreshing = false;
    ui.bulkRefreshStop = false;
    ui.bulkRefreshProgress.currentTitle = '';
    renderStage();
    if (ui.modal === 'settings' && ui.settingsSection === 'apis') renderModal();
    showToast(stopped
      ? `Stopped refresh (${ui.bulkRefreshProgress.done}/${ui.bulkRefreshProgress.total} updated)`
      : `Refreshed all ${ui.bulkRefreshProgress.done} items from API`
    );
  }
}

function closeModal() {
  if (ui.cropCleanup) {
    ui.cropCleanup();
    ui.cropCleanup = null;
  }
  ui.modal = null;
  ui.editorDraft = null;
  ui.editorEditingId = null;
  ui.editorEditingEntryId = null;
  ui.detailItemId = null;
  ui.detailEntryId = null;
  ui.detailEditMode = false;
  ui.editingDescTarget = null;
  ui.editingCastTarget = null;
  ui.confirmPayload = null;
  modalRoot.innerHTML = '';
}

// ==========================================================================
// Global Event Delegation
// ==========================================================================
document.addEventListener('click', async (e) => {
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;

  if (action === 'close-modal-backdrop' && e.target !== target) return;

  switch (action) {
    case 'go-home':
      navigateToLanding();
      break;
    case 'toggle-list-mode':
      ui.listMode = ui.listMode === 'finish' ? 'finished' : 'finish';
      ui.activeRatingFilter = 'all';
      ui.activeGenreFilter = 'all';
      transitions.navigate('forward', renderStage);
      break;
    case 'filter-tab-rating':
      ui.activeRatingFilter = target.dataset.rating || 'all';
      renderTabView();
      break;
    case 'set-franchise-order-mode': {
      const parent = store.getItem(ui.detailItemId);
      if (!parent) break;
      const mode = target.dataset.mode === 'ordered' ? 'ordered' : 'unordered';
      store.updateItem(parent.id, { franchiseOrderMode: mode });
      renderModal();
      showToast(mode === 'ordered' ? 'Switched to Ordered watch list' : 'Switched to Unordered list');
      break;
    }
    case 'move-franchise-entry': {
      e.stopPropagation();
      const entryId = target.dataset.entryId;
      const dir = Number(target.dataset.dir);
      if (ui.detailItemId && entryId) {
        store.reorderFranchiseEntry(ui.detailItemId, entryId, dir);
        renderModal();
      }
      break;
    }
    case 'set-item-rating': {
      const scope = target.dataset.scope;
      const rating = target.dataset.rating || '';
      if (scope === 'editor' && ui.editorDraft) {
        syncEditorInputsToDraft();
        ui.editorDraft.rating = rating;
        renderModal();
      } else if (scope === 'detail' && ui.detailItemId) {
        updateActiveDetailRecord({ rating });
        renderModal();
        renderStage();
      }
      break;
    }
    case 'toggle-item-genre': {
      const scope = target.dataset.scope;
      const genre = target.dataset.genre || '';
      if (!genre) break;
      const toggleIn = (arr) => {
        const list = [...(arr || [])];
        const idx = list.findIndex(g => g.toLowerCase() === genre.toLowerCase());
        if (idx >= 0) list.splice(idx, 1);
        else list.push(genre);
        return list;
      };
      if (scope === 'editor' && ui.editorDraft) {
        syncEditorInputsToDraft();
        const current = ui.editorDraft.customGenres || ui.editorDraft.genres || [];
        ui.editorDraft.customGenres = toggleIn(current);
        renderModal();
      } else if (scope === 'detail' && ui.detailItemId) {
        const ctx = getActiveDetailRecord();
        if (ctx) {
          const combined = getCombinedGenres(ctx.record);
          const next = toggleIn(combined);
          updateActiveDetailRecord({ customGenres: next, genres: [] });
          renderModal();
          renderStage();
        }
      }
      break;
    }
    case 'quick-add-genre': {
      const scope = target.dataset.scope;
      const inp = document.getElementById(`genre-picker-filter-${scope}`);
      const label = (inp?.value || ui.genrePickerSearch || '').trim();
      if (!label) {
        showToast('Type a genre name first');
        break;
      }
      store.addCustomGenre(label);
      ui.genrePickerSearch = '';
      if (scope === 'editor' && ui.editorDraft) {
        syncEditorInputsToDraft();
        const cur = ui.editorDraft.customGenres || [];
        if (!cur.some(g => g.toLowerCase() === label.toLowerCase())) {
          ui.editorDraft.customGenres = [...cur, label];
        }
      } else if (scope === 'detail' && ui.detailItemId) {
        const ctx = getActiveDetailRecord();
        if (ctx) {
          const combined = getCombinedGenres(ctx.record);
          if (!combined.some(g => g.toLowerCase() === label.toLowerCase())) {
            updateActiveDetailRecord({ customGenres: [...combined, label], genres: [] });
          }
        }
      }
      renderModal();
      showToast(`Added genre "${label}"`);
      break;
    }
    case 'add-custom-genre': {
      const inp = document.getElementById('new-custom-genre-input');
      const val = (inp?.value || '').trim();
      if (!val) { showToast('Enter a genre name'); break; }
      if (store.addCustomGenre(val)) {
        renderModal();
        showToast(`Added genre card "${val}"`);
      } else {
        showToast('Genre already exists');
      }
      break;
    }
    case 'remove-custom-genre':
      store.removeCustomGenre(target.dataset.genre);
      renderModal();
      showToast('Removed genre card');
      break;
    case 'reset-custom-genres':
      store.resetCustomGenres();
      renderModal();
      showToast('Reset genre cards to Notion defaults');
      break;
    case 'save-rating-system-name': {
      const val = (document.getElementById('rating-system-name-input')?.value || '').trim();
      if (val) {
        store.updateRatingSystemName(val);
        showToast('Rating system name updated');
      }
      break;
    }
    case 'add-rating-tier': {
      const label = (document.getElementById('new-rating-tier-label')?.value || '').trim();
      const color = document.getElementById('new-rating-tier-color')?.value || '#a855f7';
      if (!label) { showToast('Enter a tier label'); break; }
      if (store.addRatingTier({ label, color })) {
        renderModal();
        showToast(`Added tier "${label}"`);
      } else {
        showToast('Tier already exists');
      }
      break;
    }
    case 'move-rating-tier':
      store.moveRatingTier(target.dataset.tierId, Number(target.dataset.dir));
      renderModal();
      break;
    case 'remove-rating-tier':
      store.removeRatingTier(target.dataset.tierId);
      renderModal();
      showToast('Removed rating tier');
      break;
    case 'reset-rating-system':
      store.resetRatingSystem();
      renderModal();
      showToast('Reset to LTL > Cinema > Go for it');
      break;
    case 'set-csv-target-mode':
      ui.csvTargetMode = target.dataset.mode === 'finish' ? 'finish' : 'finished';
      if (ui.csvSession) ui.csvSession.listMode = ui.csvTargetMode;
      renderModal();
      break;
    case 'clear-csv-session':
      if (ui.csvAbort) ui.csvAbort.abort();
      ui.csvSession = null;
      ui.csvMatching = false;
      ui.csvProgress = { done: 0, total: 0 };
      renderModal();
      break;
    case 'toggle-csv-file': {
      const f = ui.csvSession?.files?.find(x => x.fileId === target.dataset.fileId);
      if (f) {
        f.enabled = Boolean(target.checked);
        f.rows.forEach(r => { r.include = f.enabled; });
        renderModal();
      }
      break;
    }
    case 'toggle-csv-row': {
      const idx = Number(target.dataset.idx);
      const row = ui.csvSession?.rows?.[idx];
      if (row) {
        row.include = Boolean(target.checked);
        renderModal();
      }
      break;
    }
    case 'cancel-csv-batch-match':
      if (ui.csvAbort) ui.csvAbort.abort();
      ui.csvMatching = false;
      renderModal();
      showToast('Stopped batch fetching');
      break;
    case 'run-csv-batch-match':
      runCsvBatchMatch();
      break;
    case 'edit-csv-row-poster': {
      const idx = Number(target.dataset.idx);
      const row = ui.csvSession?.rows?.[idx];
      if (!row) break;
      openConfirmModal({
        title: `Poster URL for "${row.title}"`,
        message: 'Paste an image URL (auto-upgrades CDN thumbnails to HD):',
        confirmLabel: 'Save Poster',
        inputPlaceholder: 'https://...',
        inputDefault: row.matchedData?.posterUrl || '',
        onConfirm: (val) => {
          const clean = upgradePosterUrlToHD((val || '').trim());
          if (!row.matchedData) row.matchedData = { title: row.title };
          row.matchedData.posterUrl = clean;
          row.matchStatus = clean ? 'high' : 'manual';
          openSettingsModal('csv');
          showToast('Poster updated');
        }
      });
      break;
    }
    case 'open-cast-page':
      navigateToCastPage(target.dataset.castName, target.dataset.castPhoto);
      break;
    case 'back-from-cast':
      navigateBackFromCast();
      break;
    case 'open-cast-match': {
      const itemId = target.dataset.itemId;
      const entryId = target.dataset.entryId || null;
      openDetailModal(itemId);
      if (entryId) {
        ui.detailEntryId = entryId;
        renderModal();
      }
      break;
    }
    case 'edit-franchise-entry-poster':
      openEditModalForExisting(target.dataset.itemId, target.dataset.entryId);
      break;
    case 'commit-csv-import': {
      if (!ui.csvSession) break;
      if (ui.csvSession.newGenres?.length) {
        store.addCustomGenresBatch(ui.csvSession.newGenres);
      }
      const itemsToInsert = buildStoreItemsFromCsvSession(ui.csvSession);
      if (!itemsToInsert.length) {
        showToast('No rows selected to import');
        break;
      }
      store.addItemsBatch(itemsToInsert);
      const franchiseCards = itemsToInsert.filter(it => it.mediaType === 'franchise' && it.franchiseEntries?.length);
      const count = `${itemsToInsert.length} card(s)${franchiseCards.length ? ` (including ${franchiseCards.length} franchise collection${franchiseCards.length > 1 ? 's' : ''})` : ''}`;
      ui.listMode = ui.csvSession.listMode || 'finished';
      ui.csvSession = null;
      ui.csvProgress = { done: 0, total: 0 };
      closeModal();
      renderStage();
      showToast(`Imported ${count} into ${ui.listMode}`);
      break;
    }
    case 'open-tab':
      navigateToTab(target.dataset.tabId);
      break;
    case 'open-settings':
      openSettingsModal(target.dataset.section || 'versions');
      break;
    case 'close-modal':
    case 'close-modal-backdrop':
      closeModal();
      break;
    case 'clear-search':
      ui.searchQuery = '';
      ui.searchTabFilter = 'all';
      ui.searchResults = [];
      ui.searchStats = [];
      renderLanding();
      document.getElementById('universal-search-input')?.focus();
      break;
    case 'trigger-search':
      executeSearchNow();
      break;
    case 'pick-search-result': {
      const idx = Number(target.dataset.resultIdx);
      const item = ui.searchResults[idx];
      if (item) {
        const dup = findExistingLibraryMatch(item);
        if (dup) {
          const where = dup.inFranchise ? `"${dup.item.title}" (${dup.listMode})` : dup.listMode;
          showToast(`Already added in ${where}`);
          openDetailModal(dup.item.id, dup.entry?.id || null);
        } else {
          openAddEditorFromResult(item);
        }
      }
      break;
    }
    case 'open-existing-from-search': {
      const itemId = target.dataset.itemId;
      const entryId = target.dataset.entryId || null;
      const existingItem = store.getItem(itemId);
      if (existingItem) {
        const mode = existingItem.listMode || 'finish';
        showToast(`Already added in ${mode}`);
        openDetailModal(existingItem.id, entryId);
      }
      break;
    }
    case 'set-search-tab-filter':
      ui.searchTabFilter = target.dataset.searchBucket || 'all';
      updateSearchPanelsOnly();
      break;
    case 'add-manual-from-query': {
      const q = ui.searchQuery.trim();
      const urlInfo = detectDirectUrl(q);
      openAddEditorFromResult({
        title: urlInfo ? '' : q,
        sourceUrl: urlInfo ? q : '',
        isYouTube: Boolean(urlInfo?.isYouTube),
        isPlaylist: Boolean(urlInfo?.isPlaylist),
        sourceProvider: 'Manual'
      });
      break;
    }
    case 'add-item-in-tab':
      openAddEditorFromResult({ title: '', sourceProvider: 'Manual' }, ui.activeTabId);
      break;
    case 'select-subtab':
      ui.activeSubTabId = target.dataset.subtabId;
      renderTabView();
      break;
    case 'create-subtab-inline':
    case 'create-subtab-for-tab': {
      const targetTabId = target.dataset.tabId || ui.activeTabId;
      const returnToSettings = action === 'create-subtab-for-tab';
      openConfirmModal({
        title: 'Create New Sub-Tab',
        message: 'Enter a name for the new sub-tab / group:',
        confirmLabel: 'Create Sub-Tab',
        inputPlaceholder: 'e.g. Physics, Philosophy, Podcasts...',
        onConfirm: (val) => {
          const sub = store.createSubTab(targetTabId, val);
          if (sub) {
            if (ui.activeTabId === targetTabId) ui.activeSubTabId = sub.id;
            renderStage();
            if (returnToSettings) openSettingsModal('tabs');
            showToast(`Created sub-tab "${sub.name}"`);
          }
        }
      });
      break;
    }
    case 'rename-active-subtab': {
      const tab = store.getTab(ui.activeTabId);
      const cur = tab?.subTabs.find(s => s.id === ui.activeSubTabId);
      if (!cur) break;
      openConfirmModal({
        title: 'Rename Sub-Tab',
        confirmLabel: 'Save Name',
        inputPlaceholder: 'Sub-tab name',
        inputDefault: cur.name,
        onConfirm: (val) => {
          store.renameSubTab(ui.activeTabId, cur.id, val);
          renderTabView();
        }
      });
      break;
    }
    case 'delete-subtab-by-id': {
      const tabId = target.dataset.tabId;
      const subId = target.dataset.subtabId;
      const tab = store.getTab(tabId);
      const cur = tab?.subTabs.find(s => s.id === subId);
      if (!cur) break;
      const wasSettings = ui.modal === 'settings';
      openConfirmModal({
        title: `Delete sub-tab "${cur.name}"?`,
        message: 'Items inside this sub-tab will be moved to the first remaining sub-tab.',
        confirmLabel: 'Delete Sub-Tab',
        danger: true,
        onConfirm: () => {
          store.deleteSubTab(tabId, subId);
          if (ui.activeSubTabId === subId) ui.activeSubTabId = 'all';
          renderStage();
          if (wasSettings) openSettingsModal('tabs');
          showToast('Sub-tab deleted');
        }
      });
      break;
    }
    case 'open-detail':
      openDetailModal(target.dataset.itemId);
      break;
    case 'edit-item':
      openEditModalForExisting(target.dataset.itemId);
      break;
    case 'toggle-detail-edit':
      ui.detailEditMode = !ui.detailEditMode;
      ui.editingDescTarget = null;
      ui.editingCastTarget = null;
      renderModal();
      break;
    case 'back-to-franchise':
      ui.detailEntryId = null;
      ui.detailEditMode = false;
      ui.editingDescTarget = null;
      ui.editingCastTarget = null;
      renderModal();
      break;
    case 'open-franchise-entry': {
      // Ignore if clicking the delete X or reorder arrows inside the card
      if (e.target.closest('[data-action="remove-franchise-entry"], [data-action="move-franchise-entry"]')) break;
      const entryId = target.dataset.entryId;
      const parent = store.getItem(ui.detailItemId);
      const entry = parent?.franchiseEntries?.find(en => en.id === entryId);
      if (!entry) break;
      ui.detailEntryId = entryId;
      ui.detailEditMode = false;
      ui.editingDescTarget = null;
      ui.editingCastTarget = null;
      renderModal();

      // Auto-enrich child entry (cast photos, OTT, genres, original language) on first open if missing
      if (!entry.cast?.length || !entry.genres?.length || !entry.originalLanguage) {
        ui.detailRefreshing = true;
        renderModal();
        const { settings } = store.getState();
        const enriched = await enrichItemDetails(entry, { apis: settings.apis, region: settings.region });
        updateActiveDetailRecord({
          description: enriched.description || entry.description,
          genres: enriched.genres?.length ? enriched.genres : entry.genres,
          originalLanguage: enriched.originalLanguage || entry.originalLanguage,
          runtime: enriched.runtime || entry.runtime || null,
          episodeRuntime: enriched.episodeRuntime || entry.episodeRuntime || null,
          seasons: enriched.seasons || entry.seasons || null,
          episodes: enriched.episodes || entry.episodes || null,
          cast: enriched.cast?.length ? enriched.cast : entry.cast,
          ottPlatforms: enriched.ottPlatforms?.length ? enriched.ottPlatforms : entry.ottPlatforms,
          tmdbId: enriched.tmdbId || entry.tmdbId,
          tmdbType: enriched.tmdbType || entry.tmdbType
        });
        ui.detailRefreshing = false;
        if (ui.modal === 'detail' && ui.detailEntryId === entryId) renderModal();
      }
      break;
    }
    case 'remove-franchise-entry': {
      e.stopPropagation();
      const entryId = target.dataset.entryId;
      const parent = store.getItem(ui.detailItemId);
      if (!parent) break;
      store.updateItem(parent.id, {
        franchiseEntries: (parent.franchiseEntries || []).filter(en => en.id !== entryId)
      });
      renderModal();
      showToast('Removed from franchise');
      break;
    }
    case 'run-franchise-add-search': {
      const q = (document.getElementById('franchise-add-input')?.value || '').trim();
      if (!q) break;
      ui.franchiseSearchQuery = q;
      ui.franchiseSearchLoading = true;
      renderModal();
      const { settings } = store.getState();
      try {
        const { results } = await runParallelSearch(q, { filter: 'media', apis: settings.apis, region: settings.region });
        ui.franchiseSearchResults = results.filter(r => r.mediaType !== 'franchise').slice(0, 10);
      } finally {
        ui.franchiseSearchLoading = false;
        if (ui.modal === 'detail') renderModal();
      }
      break;
    }
    case 'attach-franchise-entry': {
      const idx = Number(target.dataset.idx);
      const picked = ui.franchiseSearchResults[idx];
      const parent = store.getItem(ui.detailItemId);
      if (!picked || !parent) break;
      const newEntry = {
        id: `fe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        title: picked.title,
        year: picked.year || '',
        entryType: /show|series|tv/i.test(picked.category || '') ? 'Show' : 'Movie',
        posterUrl: upgradePosterUrlToHD(picked.posterUrl || ''),
        description: picked.description || '',
        genres: picked.genres || [],
        originalLanguage: picked.originalLanguage || '',
        cast: picked.cast || [],
        ottPlatforms: picked.ottPlatforms || [],
        tmdbId: picked.tmdbId || null,
        tmdbType: picked.tmdbType || (/show|series|tv/i.test(picked.category || '') ? 'tv' : 'movie'),
        tvmazeId: picked.tvmazeId || null,
        sourceUrl: picked.sourceUrl || '',
        isYouTube: Boolean(picked.isYouTube),
        isPlaylist: Boolean(picked.isPlaylist),
        aspectRatio: picked.isYouTube ? '16/9' : '2/3',
        posterCrop: { zoom: 100, x: 50, y: 50 }
      };
      store.updateItem(parent.id, {
        franchiseEntries: [...(parent.franchiseEntries || []), newEntry]
      });
      ui.franchiseSearchQuery = '';
      ui.franchiseSearchResults = [];
      renderModal();
      showToast(`Added "${picked.title}" to ${parent.title}`);
      break;
    }
    case 'refresh-detail-meta': {
      const ctx = getActiveDetailRecord();
      if (!ctx) break;
      const rec = ctx.record;
      ui.detailRefreshing = true;
      renderModal();
      const { settings } = store.getState();
      const enriched = await enrichItemDetails(rec, { apis: settings.apis, region: settings.region });
      const patch = {
        description: enriched.description || rec.description,
        genres: enriched.genres?.length ? enriched.genres : rec.genres,
        originalLanguage: enriched.originalLanguage || rec.originalLanguage,
        runtime: enriched.runtime || rec.runtime || null,
        episodeRuntime: enriched.episodeRuntime || rec.episodeRuntime || null,
        seasons: enriched.seasons || rec.seasons || null,
        episodes: enriched.episodes || rec.episodes || null,
        cast: enriched.cast?.length ? enriched.cast : rec.cast,
        ottPlatforms: enriched.ottPlatforms?.length ? enriched.ottPlatforms : rec.ottPlatforms,
        tmdbId: enriched.tmdbId || rec.tmdbId,
        tmdbType: enriched.tmdbType || rec.tmdbType
      };
      if (!ctx.isChildEntry && enriched.franchiseEntries?.length) {
        patch.franchiseEntries = enriched.franchiseEntries;
        if (enriched.tmdbCollectionId) patch.tmdbCollectionId = enriched.tmdbCollectionId;
      }
      updateActiveDetailRecord(patch);
      ui.detailRefreshing = false;
      if (ui.modal === 'detail') renderModal();
      showToast('Metadata refreshed from web/API');
      break;
    }
    case 'refresh-editor-meta': {
      if (!ui.editorDraft) break;
      syncEditorInputsToDraft();
      ui.editorEnriching = true;
      renderModal();
      const { settings } = store.getState();
      const enriched = await enrichItemDetails(ui.editorDraft, { apis: settings.apis, region: settings.region });
      if (ui.modal === 'editor' && ui.editorDraft) {
        if (enriched.description) ui.editorDraft.description = enriched.description;
        if (enriched.genres?.length) ui.editorDraft.genres = enriched.genres;
        if (enriched.originalLanguage) ui.editorDraft.originalLanguage = enriched.originalLanguage;
        if (enriched.runtime) ui.editorDraft.runtime = enriched.runtime;
        if (enriched.episodeRuntime) ui.editorDraft.episodeRuntime = enriched.episodeRuntime;
        if (enriched.seasons) ui.editorDraft.seasons = enriched.seasons;
        if (enriched.episodes) ui.editorDraft.episodes = enriched.episodes;
        if (enriched.cast?.length) ui.editorDraft.cast = enriched.cast;
        if (enriched.ottPlatforms?.length) ui.editorDraft.ottPlatforms = enriched.ottPlatforms;
        if (enriched.tmdbId) {
          ui.editorDraft.tmdbId = enriched.tmdbId;
          ui.editorDraft.tmdbType = enriched.tmdbType;
        }
      }
      ui.editorEnriching = false;
      if (ui.modal === 'editor') renderModal();
      break;
    }
    case 'confirm-delete-item': {
      const item = store.getItem(target.dataset.itemId);
      if (!item) break;
      openConfirmModal({
        title: `Remove "${item.title}"?`,
        message: 'This item will be removed from your watchlist.',
        confirmLabel: 'Remove',
        danger: true,
        onConfirm: () => {
          store.deleteItem(item.id);
          renderStage();
          showToast('Item removed');
        }
      });
      break;
    }
    case 'set-editor-ratio':
      if (ui.editorDraft) {
        syncEditorInputsToDraft();
        ui.editorDraft.aspectRatio = target.dataset.ratio;
        renderModal();
      }
      break;
    case 'pick-poster-candidate': {
      const idx = Number(target.dataset.idx);
      if (ui.editorDraft && ui.editorDraft.posterCandidates[idx]) {
        syncEditorInputsToDraft();
        ui.editorDraft.posterUrl = ui.editorDraft.posterCandidates[idx];
        renderModal();
      }
      break;
    }
    case 'start-desc-edit':
      if (target.dataset.scope === 'editor') syncEditorInputsToDraft();
      ui.editingDescTarget = target.dataset.scope;
      renderModal();
      document.getElementById('inline-desc-input')?.focus();
      break;
    case 'cancel-desc-edit':
      ui.editingDescTarget = null;
      renderModal();
      break;
    case 'save-desc-edit': {
      const nextDesc = (document.getElementById('inline-desc-input')?.value || '').trim();
      const scope = target.dataset.scope;
      if (scope === 'editor' && ui.editorDraft) {
        ui.editorDraft.description = nextDesc;
      } else if (scope === 'detail' && ui.detailItemId) {
        updateActiveDetailRecord({ description: nextDesc });
      }
      ui.editingDescTarget = null;
      renderModal();
      showToast('Description updated');
      break;
    }
    case 'remove-desc': {
      const scope = target.dataset.scope;
      if (scope === 'editor' && ui.editorDraft) {
        syncEditorInputsToDraft();
        ui.editorDraft.description = '';
      } else if (scope === 'detail' && ui.detailItemId) {
        updateActiveDetailRecord({ description: '' });
      }
      ui.editingDescTarget = null;
      renderModal();
      showToast('Description removed');
      break;
    }
    case 'start-cast-edit':
      if (target.dataset.scope === 'editor') syncEditorInputsToDraft();
      ui.editingCastTarget = { scope: target.dataset.scope, index: Number(target.dataset.idx) };
      renderModal();
      document.getElementById('inline-cast-name')?.focus();
      break;
    case 'cancel-cast-edit':
      ui.editingCastTarget = null;
      renderModal();
      break;
    case 'save-cast-edit': {
      const scope = target.dataset.scope;
      const idx = Number(target.dataset.idx);
      const updatedEntry = {
        name: (document.getElementById('inline-cast-name')?.value || '').trim(),
        role: (document.getElementById('inline-cast-role')?.value || '').trim(),
        photo: (document.getElementById('inline-cast-photo')?.value || '').trim()
      };
      if (!updatedEntry.name) {
        showToast('Actor name cannot be empty');
        break;
      }
      if (scope === 'editor' && ui.editorDraft) {
        const list = [...(ui.editorDraft.cast || [])];
        list[idx] = updatedEntry;
        ui.editorDraft.cast = list;
      } else if (scope === 'detail') {
        const ctx = getActiveDetailRecord();
        if (ctx) {
          const list = [...(ctx.record.cast || [])];
          list[idx] = updatedEntry;
          updateActiveDetailRecord({ cast: list });
        }
      }
      ui.editingCastTarget = null;
      renderModal();
      showToast('Cast member updated');
      break;
    }
    case 'remove-cast-member': {
      const scope = target.dataset.scope;
      const idx = Number(target.dataset.idx);
      if (scope === 'editor' && ui.editorDraft) {
        syncEditorInputsToDraft();
        ui.editorDraft.cast = (ui.editorDraft.cast || []).filter((_, i) => i !== idx);
      } else if (scope === 'detail') {
        const ctx = getActiveDetailRecord();
        if (ctx) {
          updateActiveDetailRecord({ cast: (ctx.record.cast || []).filter((_, i) => i !== idx) });
        }
      }
      ui.editingCastTarget = null;
      renderModal();
      break;
    }
    case 'clear-all-cast': {
      const scope = target.dataset.scope;
      if (scope === 'editor' && ui.editorDraft) {
        syncEditorInputsToDraft();
        ui.editorDraft.cast = [];
      } else if (scope === 'detail' && ui.detailItemId) {
        updateActiveDetailRecord({ cast: [] });
      }
      ui.editingCastTarget = null;
      renderModal();
      showToast('Cast cleared');
      break;
    }
    case 'transfer-to-finished':
      openTransferToFinishedModal(target.dataset.itemId);
      break;
    case 'transfer-franchise-entry-to-finished':
      openTransferToFinishedModal(target.dataset.itemId, target.dataset.entryId);
      break;
    case 'rotate-poster-ccw':
      if (ui.editorDraft) {
        syncEditorInputsToDraft();
        const cur = Number(ui.editorDraft.posterCrop?.rotate || 0);
        ui.editorDraft.posterCrop = { zoom: 100, x: 50, y: 50, flipH: false, flipV: false, ...(ui.editorDraft.posterCrop || {}), rotate: (cur + 270) % 360 };
        renderModal();
      }
      break;
    case 'rotate-poster-cw':
      if (ui.editorDraft) {
        syncEditorInputsToDraft();
        const cur = Number(ui.editorDraft.posterCrop?.rotate || 0);
        ui.editorDraft.posterCrop = { zoom: 100, x: 50, y: 50, flipH: false, flipV: false, ...(ui.editorDraft.posterCrop || {}), rotate: (cur + 90) % 360 };
        renderModal();
      }
      break;
    case 'toggle-poster-fliph':
      if (ui.editorDraft) {
        syncEditorInputsToDraft();
        const cur = Boolean(ui.editorDraft.posterCrop?.flipH);
        ui.editorDraft.posterCrop = { zoom: 100, x: 50, y: 50, rotate: 0, flipV: false, ...(ui.editorDraft.posterCrop || {}), flipH: !cur };
        renderModal();
      }
      break;
    case 'toggle-poster-flipv':
      if (ui.editorDraft) {
        syncEditorInputsToDraft();
        const cur = Boolean(ui.editorDraft.posterCrop?.flipV);
        ui.editorDraft.posterCrop = { zoom: 100, x: 50, y: 50, rotate: 0, flipH: false, ...(ui.editorDraft.posterCrop || {}), flipV: !cur };
        renderModal();
      }
      break;
    case 'reset-crop':
      if (ui.editorDraft) {
        syncEditorInputsToDraft();
        ui.editorDraft.posterCrop = { zoom: 100, x: 50, y: 50, rotate: 0, flipH: false, flipV: false };
        renderModal();
      }
      break;
    case 'save-editor':
      saveEditorModal();
      break;
    case 'switch-settings-sec':
      ui.settingsSection = target.dataset.section;
      renderModal();
      break;
    case 'set-ui-version':
      store.updateSettings({ uiVersion: target.dataset.version });
      applyVisualSettings();
      renderModal();
      showToast(`Switched to ${target.dataset.version.toUpperCase()}`);
      break;
    case 'set-transition-preset':
      store.updateSettings({ transitionPreset: target.dataset.preset });
      applyVisualSettings();
      renderModal();
      break;
    case 'set-card-size':
      store.updateSettings({ cardSize: target.dataset.size });
      applyVisualSettings();
      renderModal();
      break;
    case 'create-new-tab': {
      const name = document.getElementById('new-tab-name')?.value.trim();
      const hasSubTabs = document.getElementById('new-tab-submode')?.value === 'with';
      const type = document.getElementById('new-tab-type')?.value || 'media';
      if (!name) {
        showToast('Enter a tab name first');
        break;
      }
      store.createTab({ name, type, hasSubTabs });
      renderStage();
      renderModal();
      showToast(`Created tab "${name}"`);
      break;
    }
    case 'move-tab':
      store.moveTab(target.dataset.tabId, Number(target.dataset.dir));
      renderStage();
      renderModal();
      break;
    case 'confirm-delete-tab': {
      const tab = store.getTab(target.dataset.tabId);
      if (!tab) break;
      openConfirmModal({
        title: `Delete tab "${tab.name}"?`,
        message: 'All items inside this tab will also be deleted.',
        confirmLabel: 'Delete Tab',
        danger: true,
        onConfirm: () => {
          store.deleteTab(tab.id);
          if (ui.activeTabId === tab.id) navigateToLanding();
          else renderStage();
          openSettingsModal('tabs');
          showToast(`Deleted "${tab.name}"`);
        }
      });
      break;
    }
    case 'refresh-all-items-api':
      runBulkRefreshAllItems();
      break;
    case 'stop-refresh-all-api':
      ui.bulkRefreshStop = true;
      break;
    case 'save-apis':
      store.updateSettings({
        region: document.getElementById('api-region')?.value || 'IN',
        apis: {
          tmdbKey: document.getElementById('api-tmdb')?.value.trim() || '',
          omdbKey: document.getElementById('api-omdb')?.value.trim() || '',
          googleCseKey: document.getElementById('api-gcse-key')?.value.trim() || '',
          googleCseCx: document.getElementById('api-gcse-cx')?.value.trim() || '',
          googleBooksKey: document.getElementById('api-gbooks')?.value.trim() || ''
        }
      });
      renderStage();
      showToast('API settings saved locally');
      break;
    case 'export-json': {
      const blob = new Blob([store.exportJSON()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `twenty4-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported JSON backup');
      break;
    }
    case 'download-html': {
      const html = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;
      const blob = new Blob([html], { type: 'text/html' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'index.html';
      a.click();
      URL.revokeObjectURL(url);
      showToast('Downloaded index.html');
      break;
    }
    case 'confirm-reset-all':
      openConfirmModal({
        title: 'Reset All Data?',
        message: 'This clears all saved items, custom tabs, and settings in localStorage.',
        confirmLabel: 'Reset Everything',
        danger: true,
        onConfirm: () => {
          store.resetAll();
          applyVisualSettings();
          navigateToLanding();
          showToast('Reset complete');
        }
      });
      break;
    case 'execute-confirm': {
      const payload = ui.confirmPayload;
      const inputVal = document.getElementById('confirm-prompt-input')?.value;
      closeModal();
      payload?.onConfirm?.(inputVal);
      break;
    }
  }
});

// ==========================================================================
// Keyboard Quick-Jump & Global Shortcuts
// ==========================================================================
function clearQuickJump() {
  ui.quickBuffer = '';
  ui.quickMatchedTabId = null;
  clearTimeout(ui.quickTimer);
  if (quickIndicator) quickIndicator.textContent = '';
  document.querySelectorAll('.tab-pill.quick-selected').forEach(el => el.classList.remove('quick-selected'));
}

function updateQuickJumpVisuals() {
  document.querySelectorAll('.tab-pill').forEach(el => {
    el.classList.toggle('quick-selected', el.dataset.tabId === ui.quickMatchedTabId);
  });
  if (quickIndicator) {
    const tab = store.getTab(ui.quickMatchedTabId);
    quickIndicator.textContent = tab ? `${tab.name} · Press Enter ↵` : '';
  }
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (ui.modal) {
      closeModal();
      return;
    }
    if (ui.quickMatchedTabId) {
      clearQuickJump();
      return;
    }
    if (ui.route === 'cast') {
      navigateBackFromCast();
      return;
    }
    if (ui.route === 'tab') {
      navigateToLanding();
      return;
    }
  }

  const tag = document.activeElement?.tagName;
  if (ui.modal || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  if (e.key === '/') {
    e.preventDefault();
    if (ui.route !== 'landing') navigateToLanding();
    setTimeout(() => document.getElementById('universal-search-input')?.focus(), 40);
    return;
  }

  if (ui.route !== 'landing') return;

  const { tabs, settings } = store.getState();
  if (!settings.quickJumpEnabled || tabs.length === 0) return;

  if (e.key === 'Enter' && ui.quickMatchedTabId) {
    e.preventDefault();
    navigateToTab(ui.quickMatchedTabId);
    return;
  }

  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    const curIdx = tabs.findIndex(t => t.id === (ui.quickMatchedTabId || ui.activeTabId));
    const step = e.key === 'ArrowRight' ? 1 : -1;
    const nextIdx = curIdx < 0 ? 0 : (curIdx + step + tabs.length) % tabs.length;
    ui.quickMatchedTabId = tabs[nextIdx].id;
    updateQuickJumpVisuals();
    return;
  }

  if (/^[a-z0-9]$/i.test(e.key)) {
    const ch = e.key.toLowerCase();
    clearTimeout(ui.quickTimer);
    ui.quickTimer = setTimeout(() => { ui.quickBuffer = ''; }, 900);

    if (ui.quickBuffer === ch) {
      const matches = tabs.filter(t => t.name.toLowerCase().startsWith(ch));
      if (matches.length > 1) {
        const curPos = matches.findIndex(t => t.id === ui.quickMatchedTabId);
        ui.quickMatchedTabId = matches[(curPos + 1) % matches.length].id;
        updateQuickJumpVisuals();
        return;
      }
    }

    ui.quickBuffer += ch;
    let match = tabs.find(t => t.name.toLowerCase().startsWith(ui.quickBuffer));
    if (!match) {
      ui.quickBuffer = ch;
      match = tabs.find(t => t.name.toLowerCase().startsWith(ch));
    }
    if (match) {
      ui.quickMatchedTabId = match.id;
      updateQuickJumpVisuals();
    }
  }
});

// ==========================================================================
// Boot
// ==========================================================================
applyVisualSettings();
renderStage();
