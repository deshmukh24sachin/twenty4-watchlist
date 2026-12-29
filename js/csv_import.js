// ==========================================================================
// twenty4 — Deterministic Multi-File Notion CSV Analyzer & Batch API Matcher
// ==========================================================================

import { normalizeRatingId } from './config.js';
import { runParallelSearch, enrichItemDetails } from './search.js';
import { upgradePosterUrlToHD } from './poster.js';

const LANGUAGE_FIX_MAP = {
  malyalam: 'Malayalam',
  japaneese: 'Japanese',
  assameese: 'Assamese',
  mandarian: 'Mandarin',
  punjabi: 'Punjabi',
  english: 'English',
  hindi: 'Hindi',
  tamil: 'Tamil',
  telugu: 'Telugu',
  kannada: 'Kannada',
  korean: 'Korean',
  french: 'French',
  italian: 'Italian',
  spanish: 'Spanish',
  german: 'German',
  marathi: 'Marathi',
  bengali: 'Bengali'
};

const GENRE_FIX_MAP = {
  physcological: 'Psychological',
  calm: 'Calm'
};

/**
 * Strict RFC-4180 CSV parser supporting quoted fields, embedded commas,
 * escaped quotes (""), UTF-8 BOM, and CRLF/LF newlines.
 */
export function parseCSV(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter(r => r.some(cell => String(cell || '').trim() !== ''));
}

function normalizeLanguageCell(raw) {
  if (!raw) return '';
  return String(raw)
    .split(',')
    .map(part => {
      const clean = part.trim();
      if (!clean) return '';
      const fixed = LANGUAGE_FIX_MAP[clean.toLowerCase()];
      return fixed || (clean.charAt(0).toUpperCase() + clean.slice(1));
    })
    .filter(Boolean)
    .join(', ');
}

function normalizeCategoryCell(raw) {
  if (!raw) return [];
  const seen = new Set();
  const out = [];
  for (const part of String(raw).split(',')) {
    const clean = part.trim();
    if (!clean) continue;
    const fixed = GENRE_FIX_MAP[clean.toLowerCase()] || clean;
    const key = fixed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(fixed);
    }
  }
  return out;
}

function mapNotionTypeToTabId(typeRaw) {
  const lower = String(typeRaw || '').trim().toLowerCase();
  if (!lower) return 'movies';
  if (lower.includes('anime')) return 'anime';
  if (lower.includes('universe') || lower.includes('franchise')) return 'franchise';
  if (lower.includes('doc') || lower.includes('short')) return 'documentaries';
  if (lower.includes('series') || lower.includes('show') || lower.includes('tv')) return 'shows';
  if (lower.includes('book')) return 'books';
  if (lower.includes('comic') || lower.includes('manga')) return 'comics';
  return 'movies';
}

function normalizeTitleKey(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/['’`":.,!?()[\]-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function guessFranchiseNameFromFile(fileName, titles) {
  const cleanName = String(fileName || '')
    .replace(/\.csv$/i, '')
    .replace(/_all$/i, '')
    .replace(/\b[0-9a-f]{24,32}\b/gi, '')
    .replace(/untitled/gi, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleanName && cleanName.length >= 2) return cleanName;

  // Smart fallback based on well-known franchise titles inside the CSV
  const joined = (titles || []).slice(0, 8).join(' ').toLowerCase();
  if (joined.includes('iron man') && joined.includes('avengers')) return 'MCU';
  if (joined.includes('batman') || joined.includes('dark knight')) return 'Batman';
  if (joined.includes('harry potter')) return 'Harry Potter';
  if (joined.includes('star wars')) return 'Star Wars';
  if (joined.includes('lord of the rings') || joined.includes('hobbit')) return 'Middle-earth';
  if (joined.includes('fast') && joined.includes('furious')) return 'Fast & Furious';
  if (joined.includes('john wick')) return 'John Wick';
  if (joined.includes('mission impossible') || joined.includes('mission: impossible')) return 'Mission: Impossible';
  return (titles && titles[0]) ? `${titles[0]} Franchise` : 'Imported Franchise';
}

/**
 * Deterministically detects whether a Notion CSV is a Master multi-tab export,
 * a Franchise watch-order CSV, or a single-tab CSV.
 */
export function detectCsvTarget(headers, dataRows, idxType, idxCategory, idxWatch, fileName) {
  const lowerName = String(fileName || '').toLowerCase();
  if (lowerName.includes('re-watch') || lowerName.includes('master')) return 'master';

  // Franchise exports in Notion have a Watch checkbox column and no Category column
  if (idxWatch >= 0 && idxCategory < 0) return 'franchise';

  const mappedTypes = new Set();
  if (idxType >= 0) {
    for (const r of dataRows) {
      const t = String(r[idxType] || '').trim();
      if (t) mappedTypes.add(mapNotionTypeToTabId(t));
    }
  }

  if (mappedTypes.size >= 3 || (idxCategory >= 0 && mappedTypes.size >= 2)) {
    return 'master';
  }
  if (mappedTypes.size === 1) {
    return [...mappedTypes][0];
  }
  if (mappedTypes.size === 2 && mappedTypes.has('movies') && mappedTypes.has('shows') && idxCategory < 0) {
    return 'franchise';
  }
  if (lowerName.includes('anime')) return 'anime';
  if (lowerName.includes('show') || lowerName.includes('series')) return 'shows';
  if (lowerName.includes('doc')) return 'documentaries';
  if (lowerName.includes('franchise') || lowerName.includes('universe') || lowerName.includes('mcu') || lowerName.includes('batman')) return 'franchise';
  if (lowerName.includes('movie')) return 'movies';
  return 'master';
}

/**
 * Deterministically parses a single Notion CSV export into structured import rows.
 * Ignores the Watch checkbox column (keeps ALL items regardless of Watch = Yes/No).
 */
export function parseNotionCsv(csvText, {
  fileName = 'upload.csv',
  importTarget = 'auto',
  franchiseName = '',
  listMode = 'finished',
  ratingSystem = null,
  existingGenres = []
} = {}) {
  const matrix = parseCSV(csvText);
  if (matrix.length < 2) {
    return { rows: [], newGenres: [], error: `"${fileName}" has no data rows.` };
  }

  const headers = matrix[0].map(h => String(h || '').trim().toLowerCase());
  const colIndex = (candidates) => {
    for (const c of candidates) {
      const idx = headers.indexOf(c);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const idxTitle = colIndex(['name', 'title', 'item', 'movie', 'show']);
  const idxCategory = colIndex(['category', 'categories', 'genre', 'genres', 'tags']);
  const idxLanguage = colIndex(['language', 'lang', 'original language']);
  const idxType = colIndex(['type', 'tab', 'format', 'media']);
  const idxLvl = colIndex(['lvl', 'level', 'rating', 'tier']);
  const idxWatch = colIndex(['watch', 'watched', 'seen']);

  if (idxTitle < 0) {
    return { rows: [], newGenres: [], error: `"${fileName}": could not find a "Name" or "Title" column.` };
  }

  const dataRows = matrix.slice(1);
  const resolvedTarget = importTarget === 'auto'
    ? detectCsvTarget(headers, dataRows, idxType, idxCategory, idxWatch, fileName)
    : importTarget;

  const existingGenreSet = new Set((existingGenres || []).map(g => g.toLowerCase()));
  const newGenresMap = new Map();
  const rows = [];
  const fileId = `file_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  for (let r = 0; r < dataRows.length; r++) {
    const cells = dataRows[r];
    const title = String(cells[idxTitle] || '').trim();
    if (!title) continue;

    // Note: Watch column is intentionally ignored — ALL items are preserved!
    const rawType = idxType >= 0 ? String(cells[idxType] || '').trim() : '';
    const rawLvl = idxLvl >= 0 ? String(cells[idxLvl] || '').trim() : '';
    const rawLang = idxLanguage >= 0 ? String(cells[idxLanguage] || '').trim() : '';
    const rawCat = idxCategory >= 0 ? String(cells[idxCategory] || '').trim() : '';

    const customGenres = normalizeCategoryCell(rawCat);
    for (const g of customGenres) {
      const k = g.toLowerCase();
      if (!existingGenreSet.has(k) && !newGenresMap.has(k)) {
        newGenresMap.set(k, g);
      }
    }

    const rating = normalizeRatingId(rawLvl, ratingSystem);
    const originalLanguage = normalizeLanguageCell(rawLang);
    const autoTabId = mapNotionTypeToTabId(rawType);
    const targetTabId = resolvedTarget === 'master' ? autoTabId : resolvedTarget;
    const entryType = /show|series|tv/i.test(rawType) ? 'Show' : 'Movie';

    rows.push({
      rowId: `csv_${fileId}_${r}`,
      fileId,
      fileName,
      orderIndex: rows.length + 1,
      title,
      rawType,
      autoTabId,
      entryType,
      targetTabId,
      listMode,
      rating,
      rawLvl,
      originalLanguage,
      customGenres,
      matchStatus: 'pending', // 'pending' | 'exact' | 'high' | 'check' | 'manual'
      selectedCandidateIdx: 0,
      candidates: [],
      matchedData: null,
      include: true
    });
  }

  const resolvedFranchiseName = String(franchiseName || '').trim()
    || (resolvedTarget === 'franchise' ? guessFranchiseNameFromFile(fileName, rows.map(r => r.title)) : '');

  const signature = rows.map(r => normalizeTitleKey(r.title)).sort().join('|');

  return {
    fileId,
    fileName,
    importTarget: resolvedTarget,
    franchiseName: resolvedFranchiseName,
    listMode,
    rows,
    newGenres: [...newGenresMap.values()],
    signature,
    enabled: true,
    isDuplicate: false,
    duplicateOf: '',
    error: null
  };
}

/**
 * Analyzes multiple uploaded/dropped CSV files at once, auto-routing each file
 * and auto-flagging duplicate Notion exports (e.g. foo.csv + foo_all.csv).
 */
export function analyzeMultipleNotionCsvFiles(filesList, {
  forcedTarget = 'auto',
  franchiseName = '',
  listMode = 'finished',
  ratingSystem = null,
  existingGenres = []
} = {}) {
  const parsedFiles = [];
  const errors = [];
  const seenSignatures = new Map();
  const allNewGenres = new Map();

  for (const f of filesList) {
    const res = parseNotionCsv(f.text, {
      fileName: f.name,
      importTarget: forcedTarget,
      franchiseName: filesList.length === 1 ? franchiseName : '',
      listMode,
      ratingSystem,
      existingGenres
    });

    if (res.error) {
      errors.push(res.error);
      continue;
    }

    if (res.signature && seenSignatures.has(res.signature)) {
      res.isDuplicate = true;
      res.duplicateOf = seenSignatures.get(res.signature);
      res.enabled = false;
      res.rows.forEach(row => { row.include = false; });
    } else if (res.signature) {
      seenSignatures.set(res.signature, res.fileName);
    }

    for (const g of res.newGenres) {
      allNewGenres.set(g.toLowerCase(), g);
    }

    parsedFiles.push(res);
  }

  return {
    files: parsedFiles,
    rows: parsedFiles.flatMap(pf => pf.rows),
    newGenres: [...allNewGenres.values()],
    listMode,
    errors
  };
}

/**
 * Updates a single file's target tab/franchise mode inside a multi-file session.
 */
export function retargetCsvFileInSession(session, fileId, newTarget) {
  const fileEntry = session?.files?.find(f => f.fileId === fileId);
  if (!fileEntry) return;
  fileEntry.importTarget = newTarget;
  if (newTarget === 'franchise' && !fileEntry.franchiseName) {
    fileEntry.franchiseName = guessFranchiseNameFromFile(fileEntry.fileName, fileEntry.rows.map(r => r.title));
  }
  for (const row of fileEntry.rows) {
    row.targetTabId = newTarget === 'master' ? row.autoTabId : newTarget;
  }
}

/**
 * Matches a single parsed CSV row against parallel APIs and scores confidence.
 */
export async function matchCsvRowWithApis(row, { apis = {}, region = 'IN', signal } = {}) {
  const filter = row.targetTabId === 'books' ? 'books'
    : row.targetTabId === 'comics' ? 'comics'
    : 'media';

  try {
    const { results } = await runParallelSearch(row.title, { filter, apis, region, signal });
    if (!results || results.length === 0) {
      return {
        ...row,
        matchStatus: 'manual',
        candidates: [],
        selectedCandidateIdx: -1,
        matchedData: null
      };
    }

    const targetKey = normalizeTitleKey(row.title);
    const wantShow = row.targetTabId === 'shows' || row.entryType === 'Show';
    const wantAnime = row.targetTabId === 'anime';
    const wantFranchise = row.targetTabId === 'franchise';

    const scored = results.map(r => {
      const rKey = normalizeTitleKey(r.title);
      let score = 0;
      if (rKey === targetKey) score += 100;
      else if (rKey.startsWith(targetKey) || targetKey.startsWith(rKey)) score += 65;
      else if (rKey.includes(targetKey) || targetKey.includes(rKey)) score += 45;

      const cat = String(r.category || '').toLowerCase();
      if (wantFranchise && r.mediaType === 'franchise') score += 40;
      if (wantAnime && (cat.includes('anime') || r.sourceProvider === 'Jikan')) score += 30;
      if (wantShow && (cat.includes('tv') || cat.includes('show') || cat.includes('series'))) score += 25;
      if (!wantShow && !wantFranchise && (cat.includes('movie') || cat.includes('film'))) score += 20;
      if (r.posterUrl) score += 10;
      if (r.sourceProvider === 'TMDB') score += 8;

      return { result: r, score, exact: rKey === targetKey };
    });

    scored.sort((a, b) => b.score - a.score);
    const topCandidates = scored.slice(0, 5).map(s => ({
      ...s.result,
      posterUrl: upgradePosterUrlToHD(s.result.posterUrl || '')
    }));

    const best = scored[0];
    let matchStatus = 'check';
    if (best.exact && best.result.posterUrl) matchStatus = 'exact';
    else if (best.score >= 75) matchStatus = 'high';

    let matchedData = topCandidates[0] || null;
    if (matchedData) {
      try {
        const enriched = await enrichItemDetails(matchedData, { apis, region });
        matchedData = {
          ...matchedData,
          description: enriched.description || matchedData.description || '',
          genres: enriched.genres?.length ? enriched.genres : (matchedData.genres || []),
          originalLanguage: row.originalLanguage || enriched.originalLanguage || matchedData.originalLanguage || '',
          runtime: enriched.runtime || matchedData.runtime || null,
          episodeRuntime: enriched.episodeRuntime || matchedData.episodeRuntime || null,
          seasons: enriched.seasons || matchedData.seasons || null,
          episodes: enriched.episodes || matchedData.episodes || null,
          cast: enriched.cast?.length ? enriched.cast : (matchedData.cast || []),
          ottPlatforms: enriched.ottPlatforms?.length ? enriched.ottPlatforms : (matchedData.ottPlatforms || []),
          tmdbId: enriched.tmdbId || matchedData.tmdbId || null,
          tmdbType: enriched.tmdbType || matchedData.tmdbType || null,
          tmdbCollectionId: enriched.tmdbCollectionId || matchedData.tmdbCollectionId || null,
          franchiseEntries: enriched.franchiseEntries?.length ? enriched.franchiseEntries : (matchedData.franchiseEntries || [])
        };
      } catch {
        // Keep base candidate if enrichment fails
      }
    }

    return {
      ...row,
      matchStatus,
      candidates: topCandidates,
      selectedCandidateIdx: 0,
      matchedData
    };
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    return {
      ...row,
      matchStatus: 'manual',
      candidates: [],
      selectedCandidateIdx: -1,
      matchedData: null
    };
  }
}

/**
 * Converts a multi-file (or single-file) reviewed CSV session into store-ready item records.
 */
export function buildStoreItemsFromCsvSession(session) {
  const files = session?.files || [];
  const allItems = [];
  const listMode = session?.listMode || 'finished';

  for (const fileEntry of files) {
    if (!fileEntry.enabled) continue;
    const included = (fileEntry.rows || []).filter(r => r.include);
    if (!included.length) continue;

    if (fileEntry.importTarget === 'franchise') {
      const entries = included.map((r, idx) => {
        const m = r.matchedData || {};
        return {
          id: `fe_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
          title: m.title || r.title,
          year: m.year || '',
          entryType: r.entryType || (/show|series|tv/i.test(m.category || '') ? 'Show' : 'Movie'),
          posterUrl: upgradePosterUrlToHD(m.posterUrl || ''),
          description: m.description || '',
          genres: Array.isArray(m.genres) ? m.genres : [],
          customGenres: Array.isArray(r.customGenres) ? r.customGenres : [],
          rating: r.rating || '',
          originalLanguage: r.originalLanguage || m.originalLanguage || '',
          runtime: m.runtime || null,
          episodeRuntime: m.episodeRuntime || null,
          seasons: m.seasons || null,
          episodes: m.episodes || null,
          cast: Array.isArray(m.cast) ? m.cast : [],
          ottPlatforms: Array.isArray(m.ottPlatforms) ? m.ottPlatforms : [],
          tmdbId: m.tmdbId || null,
          tmdbType: m.tmdbType || (r.entryType === 'Show' ? 'tv' : 'movie'),
          tvmazeId: m.tvmazeId || null,
          sourceUrl: m.sourceUrl || '',
          isYouTube: false,
          isPlaylist: false,
          aspectRatio: '2/3',
          posterCrop: { zoom: 100, x: 50, y: 50 }
        };
      });

      const firstPoster = entries.find(e => e.posterUrl)?.posterUrl || '';
      const title = fileEntry.franchiseName || 'Imported Franchise';

      allItems.push({
        tabId: 'franchise',
        listMode,
        title,
        mediaType: 'franchise',
        description: `${title} collection (${entries.length} titles imported from Notion CSV).`,
        genres: [],
        customGenres: [],
        rating: '',
        originalLanguage: entries.find(e => e.originalLanguage)?.originalLanguage || '',
        posterUrl: firstPoster,
        aspectRatio: '2/3',
        sourceProvider: 'Notion CSV',
        franchiseOrderMode: 'ordered',
        franchiseEntries: entries
      });
    } else {
      for (const r of included) {
        const m = r.matchedData || {};
        const isFranchiseTab = r.targetTabId === 'franchise';
        allItems.push({
          tabId: r.targetTabId,
          listMode,
          title: m.title || r.title,
          year: m.year || '',
          mediaType: isFranchiseTab ? 'franchise' : (r.targetTabId === 'books' ? 'book' : r.targetTabId === 'comics' ? 'comic' : 'media'),
          description: m.description || '',
          genres: Array.isArray(m.genres) ? m.genres : [],
          customGenres: Array.isArray(r.customGenres) ? r.customGenres : [],
          rating: r.rating || '',
          originalLanguage: r.originalLanguage || m.originalLanguage || '',
          runtime: m.runtime || null,
          episodeRuntime: m.episodeRuntime || null,
          seasons: m.seasons || null,
          episodes: m.episodes || null,
          cast: Array.isArray(m.cast) ? m.cast : [],
          ottPlatforms: Array.isArray(m.ottPlatforms) ? m.ottPlatforms : [],
          posterUrl: upgradePosterUrlToHD(m.posterUrl || ''),
          aspectRatio: '2/3',
          sourceProvider: m.sourceProvider ? `CSV + ${m.sourceProvider}` : 'Notion CSV',
          tmdbId: m.tmdbId || null,
          tmdbType: m.tmdbType || null,
          tmdbCollectionId: m.tmdbCollectionId || null,
          tvmazeId: m.tvmazeId || null,
          imdbId: m.imdbId || null,
          franchiseOrderMode: isFranchiseTab ? 'ordered' : 'unordered',
          franchiseEntries: isFranchiseTab && Array.isArray(m.franchiseEntries) ? m.franchiseEntries : []
        });
      }
    }
  }

  return allItems;
}
