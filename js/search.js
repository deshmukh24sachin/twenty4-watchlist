// ==========================================================================
// twenty4 — Fast Parallel Multi-Engine Search, YouTube Detector & Auto-Enricher
// Automatically extracts description, original language, genres, OTT & cast photos.
// ==========================================================================

import { formatLanguage, matchOttProviderId } from './config.js';

const FETCH_TIMEOUT_MS = 5500;

async function fetchJsonWithTimeout(url, signal, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    signal.addEventListener('abort', onParentAbort, { once: true });
  }
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

function stripHtml(html) {
  if (!html) return '';
  return String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseMinutesFromDuration(str) {
  if (!str) return null;
  const s = String(str);
  const hrMatch = s.match(/(\d+)\s*(?:hr|h|hour)/i);
  const minMatch = s.match(/(\d+)\s*(?:min|m)\b/i);
  let total = 0;
  if (hrMatch) total += Number(hrMatch[1]) * 60;
  if (minMatch) total += Number(minMatch[1]);
  if (total > 0) return total;
  const plain = s.match(/^\s*(\d+)\s*$/);
  return plain ? Number(plain[1]) : null;
}

// ==========================================================================
// 1. URL & YouTube Video / Playlist Detection
// ==========================================================================
export function detectDirectUrl(input) {
  const trimmed = String(input || '').trim();
  const urlMatch = trimmed.match(/https?:\/\/\S+/i);
  if (!urlMatch) return null;

  const rawUrl = urlMatch[0];
  const surroundingText = trimmed.replace(rawUrl, '').replace(/[\-|—:]+$/g, '').trim();

  try {
    const u = new URL(rawUrl);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const isYouTube =
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtu.be';

    if (isYouTube) {
      const listId = u.searchParams.get('list');
      let videoId = u.searchParams.get('v');
      if (host === 'youtu.be') videoId = u.pathname.slice(1).split('/')[0];
      if (!videoId && u.pathname.startsWith('/shorts/')) {
        videoId = u.pathname.split('/')[2];
      }
      const isPlaylist = Boolean(listId && (u.pathname.includes('/playlist') || !videoId));
      return {
        isUrl: true,
        isYouTube: true,
        isPlaylist: Boolean(listId),
        onlyPlaylist: isPlaylist,
        videoId: videoId || '',
        listId: listId || '',
        url: rawUrl,
        host
      };
    }

    // Extract searchable title from Google Search / Share, Wikipedia, Letterboxd, TMDB, Goodreads URLs
    let extractedQuery = '';
    const isGoogleHost = /(^|\.)google\.[a-z.]+$/i.test(host) || host === 'share.google' || host === 'g.co';
    if (isGoogleHost) {
      const qParam = u.searchParams.get('q') || u.searchParams.get('query');
      if (qParam) {
        extractedQuery = qParam.replace(/\+/g, ' ').trim();
      } else if (surroundingText) {
        extractedQuery = surroundingText;
      }
    } else if (host.endsWith('wikipedia.org') && u.pathname.startsWith('/wiki/')) {
      extractedQuery = decodeURIComponent(u.pathname.slice(6)).replace(/_/g, ' ').replace(/\s*\([^)]*\)\s*$/, '').trim();
    } else if (host === 'letterboxd.com' && u.pathname.startsWith('/film/')) {
      extractedQuery = decodeURIComponent(u.pathname.split('/')[2] || '').replace(/-/g, ' ').trim();
    } else if (host === 'themoviedb.org' && /^\/(movie|tv)\//.test(u.pathname)) {
      const slug = u.pathname.split('/')[2] || '';
      extractedQuery = decodeURIComponent(slug.replace(/^\d+-?/, '')).replace(/-/g, ' ').trim();
    } else if (host === 'goodreads.com' && u.pathname.includes('/book/show/')) {
      const slug = u.pathname.split('/book/show/')[1] || '';
      extractedQuery = decodeURIComponent(slug.replace(/^\d+[.-]?/, '')).replace(/[-_]+/g, ' ').trim();
    } else if (surroundingText && surroundingText.length >= 2) {
      extractedQuery = surroundingText;
    }

    if (extractedQuery) {
      return {
        isUrl: true,
        isYouTube: false,
        isPlaylist: false,
        isSearchableShareUrl: true,
        extractedQuery,
        url: rawUrl,
        host
      };
    }

    return {
      isUrl: true,
      isYouTube: false,
      isPlaylist: false,
      url: rawUrl,
      host
    };
  } catch {
    return null;
  }
}

export async function resolveUrlResult(urlInfo, signal) {
  if (urlInfo.isYouTube) {
    let title = urlInfo.onlyPlaylist ? 'YouTube Playlist' : 'YouTube Video';
    let author = 'YouTube';
    let posterUrl = urlInfo.videoId
      ? `https://i.ytimg.com/vi/${urlInfo.videoId}/hqdefault.jpg`
      : '';

    try {
      const oembed = await fetchJsonWithTimeout(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(urlInfo.url)}&format=json`,
        signal,
        4000
      );
      if (oembed.title) title = oembed.title;
      if (oembed.author_name) author = oembed.author_name;
      if (oembed.thumbnail_url) posterUrl = oembed.thumbnail_url;
    } catch {
      // oEmbed fallback remains usable
    }

    return {
      id: `yt_${Date.now()}`,
      title,
      year: '',
      category: urlInfo.isPlaylist ? 'YouTube Playlist' : 'YouTube Video',
      mediaType: 'media',
      suggestedTabId: 'documentaries',
      sourceProvider: 'YouTube',
      posterUrl,
      posterCandidates: posterUrl ? [posterUrl] : [],
      aspectRatio: '16/9',
      description: `YouTube ${urlInfo.isPlaylist ? 'playlist' : 'video'} by ${author}.`,
      genres: [urlInfo.isPlaylist ? 'Playlist' : 'YouTube'],
      originalLanguage: '',
      cast: [],
      ottPlatforms: ['youtube'],
      author,
      sourceUrl: urlInfo.url,
      isYouTube: true,
      isPlaylist: urlInfo.isPlaylist
    };
  }

  const cleanHost = urlInfo.host;
  return {
    id: `url_${Date.now()}`,
    title: decodeURIComponent(urlInfo.url.split('/').filter(Boolean).pop() || cleanHost).replace(/[-_]+/g, ' '),
    year: '',
    category: `Web Link · ${cleanHost}`,
    mediaType: 'text',
    suggestedTabId: 'intellect',
    sourceProvider: cleanHost,
    posterUrl: '',
    posterCandidates: [],
    aspectRatio: '16/9',
    description: `External link from ${cleanHost}`,
    genres: ['Web'],
    originalLanguage: '',
    cast: [],
    ottPlatforms: [],
    sourceUrl: urlInfo.url,
    isYouTube: false,
    isPlaylist: false
  };
}

// ==========================================================================
// 2. Parallel Search Adapters
// ==========================================================================

async function searchTMDB(q, apis, region, signal) {
  if (!apis.tmdbKey) return [];
  const data = await fetchJsonWithTimeout(
    `https://api.themoviedb.org/3/search/multi?api_key=${encodeURIComponent(apis.tmdbKey)}&query=${encodeURIComponent(q)}&include_adult=false`,
    signal
  );
  return (data.results || [])
    .filter(r => r.media_type === 'movie' || r.media_type === 'tv')
    .slice(0, 8)
    .map(r => {
      const poster = r.poster_path ? `https://image.tmdb.org/t/p/w780${r.poster_path}` : '';
      const isDoc = Array.isArray(r.genre_ids) && r.genre_ids.includes(99);
      return {
        id: `tmdb_${r.media_type}_${r.id}`,
        tmdbId: r.id,
        tmdbType: r.media_type,
        title: r.title || r.name || 'Untitled',
        year: (r.release_date || r.first_air_date || '').slice(0, 4),
        category: isDoc ? 'Documentary' : (r.media_type === 'tv' ? 'TV Show' : 'Movie'),
        mediaType: 'media',
        suggestedTabId: isDoc ? 'documentaries' : (r.media_type === 'tv' ? 'shows' : 'movies'),
        sourceProvider: 'TMDB',
        posterUrl: poster,
        posterCandidates: poster ? [poster] : [],
        aspectRatio: '2/3',
        description: r.overview || '',
        genres: [],
        originalLanguage: formatLanguage(r.original_language),
        cast: [],
        ottPlatforms: [],
        region
      };
    });
}

async function searchTMDBCollections(q, apis, signal) {
  if (!apis.tmdbKey) return [];
  const data = await fetchJsonWithTimeout(
    `https://api.themoviedb.org/3/search/collection?api_key=${encodeURIComponent(apis.tmdbKey)}&query=${encodeURIComponent(q)}&include_adult=false`,
    signal
  );
  return (data.results || []).slice(0, 5).map(c => {
    const poster = c.poster_path ? `https://image.tmdb.org/t/p/w780${c.poster_path}` : '';
    const cleanName = String(c.name || 'Untitled Collection').replace(/\s+Collection$/i, '').trim();
    return {
      id: `tmdb_col_${c.id}`,
      tmdbCollectionId: c.id,
      title: cleanName,
      year: '',
      category: 'Franchise Collection',
      mediaType: 'franchise',
      suggestedTabId: 'franchise',
      sourceProvider: 'TMDB Collection',
      posterUrl: poster,
      posterCandidates: poster ? [poster] : [],
      aspectRatio: '2/3',
      description: c.overview || '',
      genres: ['Franchise'],
      originalLanguage: '',
      cast: [],
      ottPlatforms: [],
      franchiseEntries: []
    };
  });
}

async function searchWikipediaFranchises(q, signal) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(`"${q}" ("film series" OR "franchise" OR "trilogy")`)}&gsrlimit=3&prop=pageimages|extracts&piprop=thumbnail&pithumbsize=500&exintro=1&explaintext=1&exsentences=3&format=json&origin=*`;
  const data = await fetchJsonWithTimeout(url, signal);
  const pages = Object.values(data.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
  return pages
    .filter(p => /film series|franchise|trilogy|cinematic universe|series of films/i.test(`${p.title} ${p.extract || ''}`))
    .slice(0, 2)
    .map(p => {
      const cleanName = p.title.replace(/\s*\([^)]*\)\s*$/, '').trim();
      const poster = p.thumbnail?.source || '';
      return {
        id: `wiki_fr_${p.pageid}`,
        wikiTitle: p.title,
        title: cleanName,
        year: '',
        category: 'Franchise Collection',
        mediaType: 'franchise',
        suggestedTabId: 'franchise',
        sourceProvider: 'Franchise · Wiki',
        posterUrl: poster,
        posterCandidates: poster ? [poster] : [],
        aspectRatio: '2/3',
        description: p.extract || '',
        genres: ['Franchise'],
        originalLanguage: '',
        cast: [],
        ottPlatforms: [],
        franchiseEntries: []
      };
    });
}

async function searchOMDb(q, apis, signal) {
  if (!apis.omdbKey) return [];
  const data = await fetchJsonWithTimeout(
    `https://www.omdbapi.com/?apikey=${encodeURIComponent(apis.omdbKey)}&s=${encodeURIComponent(q)}`,
    signal
  );
  if (!data.Search) return [];
  return data.Search.slice(0, 6).map(r => {
    const poster = r.Poster && r.Poster !== 'N/A' ? r.Poster : '';
    return {
      id: `omdb_${r.imdbID}`,
      imdbId: r.imdbID,
      title: r.Title,
      year: r.Year || '',
      category: r.Type === 'series' ? 'TV Series' : 'Movie',
      mediaType: 'media',
      suggestedTabId: r.Type === 'series' ? 'shows' : 'movies',
      sourceProvider: 'OMDb',
      posterUrl: poster,
      posterCandidates: poster ? [poster] : [],
      aspectRatio: '2/3',
      description: '',
      genres: [],
      originalLanguage: '',
      cast: [],
      ottPlatforms: []
    };
  });
}

async function searchITunes(q, mediaParam, categoryLabel, mediaType, signal) {
  const data = await fetchJsonWithTimeout(
    `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=${mediaParam}&limit=6`,
    signal
  );
  return (data.results || []).map(r => {
    const hdArt = (r.artworkUrl100 || r.artworkUrl60 || '').replace(/100x100bb|60x60bb/, '600x600bb');
    const isDoc = /documentary/i.test(r.primaryGenreName || '');
    const suggestedTabId = isDoc
      ? 'documentaries'
      : mediaParam === 'tvShow'
        ? 'shows'
        : 'movies';
    return {
      id: `itunes_${mediaParam}_${r.trackId || r.collectionId || Math.random()}`,
      title: r.trackName || r.collectionName || 'Untitled',
      year: (r.releaseDate || '').slice(0, 4),
      category: isDoc ? 'Documentary' : categoryLabel,
      mediaType,
      suggestedTabId,
      sourceProvider: 'iTunes',
      posterUrl: hdArt,
      posterCandidates: hdArt ? [hdArt] : [],
      aspectRatio: mediaParam === 'music' ? '1/1' : '2/3',
      description: r.longDescription || r.shortDescription || r.description || '',
      genres: r.primaryGenreName ? [r.primaryGenreName] : [],
      originalLanguage: '',
      cast: [],
      author: r.artistName || '',
      ottPlatforms: []
    };
  });
}

async function searchTVMaze(q, signal) {
  const data = await fetchJsonWithTimeout(
    `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`,
    signal
  );
  return (data || []).slice(0, 6).map(({ show }) => {
    const poster = show.image?.original || show.image?.medium || '';
    const isDoc = /documentary/i.test(show.type || '') || (show.genres || []).some(g => /documentary/i.test(g));
    return {
      id: `tvmaze_${show.id}`,
      tvmazeId: show.id,
      title: show.name,
      year: (show.premiered || '').slice(0, 4),
      category: isDoc ? 'Documentary' : (show.type || 'TV Show'),
      mediaType: 'media',
      suggestedTabId: isDoc ? 'documentaries' : 'shows',
      sourceProvider: 'TVMaze',
      posterUrl: poster,
      posterCandidates: poster ? [poster] : [],
      aspectRatio: '2/3',
      description: stripHtml(show.summary),
      genres: Array.isArray(show.genres) ? show.genres : [],
      originalLanguage: show.language || '',
      episodeRuntime: show.averageRuntime || show.runtime || null,
      cast: [],
      ottPlatforms: []
    };
  });
}

async function searchGoogleBooks(q, apis, signal) {
  const keyPart = apis.googleBooksKey ? `&key=${encodeURIComponent(apis.googleBooksKey)}` : '';
  const data = await fetchJsonWithTimeout(
    `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=6${keyPart}`,
    signal
  );
  return (data.items || []).map(item => {
    const v = item.volumeInfo || {};
    let thumb = v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail || '';
    if (thumb) {
      thumb = thumb.replace(/^http:/, 'https:').replace('&edge=curl', '').replace('zoom=1', 'zoom=2');
    }
    return {
      id: `gbooks_${item.id}`,
      title: v.title || 'Untitled Book',
      year: (v.publishedDate || '').slice(0, 4),
      category: 'Book',
      mediaType: 'book',
      suggestedTabId: 'books',
      sourceProvider: 'Google Books',
      posterUrl: thumb,
      posterCandidates: thumb ? [thumb] : [],
      aspectRatio: '2/3',
      description: v.description || '',
      genres: Array.isArray(v.categories) ? v.categories : [],
      originalLanguage: formatLanguage(v.language),
      author: Array.isArray(v.authors) ? v.authors.join(', ') : '',
      pages: v.pageCount ? String(v.pageCount) : '',
      seriesName: '',
      seriesTotal: '',
      cast: [],
      ottPlatforms: []
    };
  });
}

async function searchOpenLibrary(q, signal) {
  const data = await fetchJsonWithTimeout(
    `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=6&fields=key,title,author_name,first_publish_year,cover_i,number_of_pages_median,language,subject`,
    signal
  );
  return (data.docs || []).map(doc => {
    const cover = doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg` : '';
    return {
      id: `openlib_${doc.key}`,
      title: doc.title || 'Untitled Book',
      year: doc.first_publish_year ? String(doc.first_publish_year) : '',
      category: 'Book',
      mediaType: 'book',
      suggestedTabId: 'books',
      sourceProvider: 'Open Library',
      posterUrl: cover,
      posterCandidates: cover ? [cover] : [],
      aspectRatio: '2/3',
      description: '',
      genres: Array.isArray(doc.subject) ? doc.subject.slice(0, 3) : [],
      originalLanguage: Array.isArray(doc.language) ? formatLanguage(doc.language[0]) : '',
      author: Array.isArray(doc.author_name) ? doc.author_name.slice(0, 2).join(', ') : '',
      pages: doc.number_of_pages_median ? String(doc.number_of_pages_median) : '',
      seriesName: '',
      seriesTotal: '',
      cast: [],
      ottPlatforms: []
    };
  });
}

async function searchJikan(q, type, signal) {
  const data = await fetchJsonWithTimeout(
    `https://api.jikan.moe/v4/${type}?q=${encodeURIComponent(q)}&limit=5`,
    signal
  );
  return (data.data || []).map(entry => {
    const poster = entry.images?.jpg?.large_image_url || entry.images?.jpg?.image_url || '';
    const isManga = type === 'manga';
    const isMovie = entry.type === 'Movie';
    return {
      id: `jikan_${type}_${entry.mal_id}`,
      title: entry.title_english || entry.title || 'Untitled',
      year: entry.year ? String(entry.year) : (entry.published?.prop?.from?.year ? String(entry.published.prop.from.year) : ''),
      category: isManga ? 'Manga / Comic' : (entry.type || 'Anime'),
      mediaType: isManga ? 'comic' : 'media',
      suggestedTabId: isManga ? 'comics' : 'anime',
      sourceProvider: 'Jikan',
      posterUrl: poster,
      posterCandidates: poster ? [poster] : [],
      aspectRatio: '2/3',
      description: entry.synopsis || '',
      genres: (entry.genres || []).map(g => g.name),
      originalLanguage: 'Japanese',
      runtime: !isManga && isMovie ? parseMinutesFromDuration(entry.duration) : null,
      episodeRuntime: !isManga && !isMovie ? parseMinutesFromDuration(entry.duration) : null,
      episodes: !isManga && entry.episodes ? Number(entry.episodes) : null,
      seasons: !isManga && !isMovie && entry.episodes ? 1 : null,
      author: isManga && entry.authors ? entry.authors.map(a => a.name).join(', ') : '',
      cast: [],
      ottPlatforms: []
    };
  });
}

async function searchWikipedia(q, signal) {
  const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=6&prop=pageimages|extracts&piprop=thumbnail&pithumbsize=500&exintro=1&explaintext=1&exsentences=3&format=json&origin=*`;
  const data = await fetchJsonWithTimeout(url, signal);
  const pages = Object.values(data.query?.pages || {});
  return pages
    .sort((a, b) => (a.index || 0) - (b.index || 0))
    .map(p => {
      const poster = p.thumbnail?.source || '';
      const isDoc = /documentary/i.test(p.extract || '');
      const isShow = /television series|tv series|miniseries/i.test(p.extract || '');
      return {
        id: `wiki_${p.pageid}`,
        wikiTitle: p.title,
        title: p.title,
        year: '',
        category: isDoc ? 'Documentary (Wiki)' : isShow ? 'TV Show (Wiki)' : 'Universal / Wiki',
        mediaType: 'media',
        suggestedTabId: isDoc ? 'documentaries' : isShow ? 'shows' : 'movies',
        sourceProvider: 'Wikipedia',
        posterUrl: poster,
        posterCandidates: poster ? [poster] : [],
        aspectRatio: '2/3',
        description: p.extract || '',
        genres: [],
        originalLanguage: '',
        cast: [],
        ottPlatforms: [],
        sourceUrl: `https://en.wikipedia.org/?curid=${p.pageid}`
      };
    });
}

async function searchGoogleCSE(q, apis, signal) {
  if (!apis.googleCseKey || !apis.googleCseCx) return [];
  const url = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(apis.googleCseKey)}&cx=${encodeURIComponent(apis.googleCseCx)}&q=${encodeURIComponent(q)}&num=5`;
  const data = await fetchJsonWithTimeout(url, signal);
  return (data.items || []).map((item, idx) => {
    const img = item.pagemap?.cse_image?.[0]?.src || item.pagemap?.cse_thumbnail?.[0]?.src || '';
    return {
      id: `gcse_${idx}_${Date.now()}`,
      title: item.title,
      year: '',
      category: 'Google Web',
      mediaType: 'media',
      suggestedTabId: 'movies',
      sourceProvider: 'Google CSE',
      posterUrl: img,
      posterCandidates: img ? [img] : [],
      aspectRatio: '2/3',
      description: item.snippet || '',
      genres: [],
      originalLanguage: '',
      cast: [],
      ottPlatforms: [],
      sourceUrl: item.link || ''
    };
  });
}

// ==========================================================================
// 3. Parallel Orchestrator
// ==========================================================================
export async function runParallelSearch(query, { filter = 'all', apis = {}, region = 'IN', signal } = {}) {
  const trimmed = String(query || '').trim();
  if (!trimmed) return { results: [], stats: [] };

  let searchTerm = trimmed;
  const urlInfo = detectDirectUrl(trimmed);
  if (urlInfo) {
    if (urlInfo.isSearchableShareUrl && urlInfo.extractedQuery) {
      // Google Search / Wikipedia / Letterboxd / TMDB / Goodreads link -> search all engines using extracted title!
      searchTerm = urlInfo.extractedQuery;
    } else {
      const urlItem = await resolveUrlResult(urlInfo, signal);
      return {
        results: [urlItem],
        stats: [{ engine: urlInfo.isYouTube ? 'YouTube' : 'Direct URL', ok: true, count: 1 }]
      };
    }
  }

  const tasks = [];
  const addTask = (name, fn) => {
    const started = performance.now();
    tasks.push(
      fn()
        .then(items => ({ name, ok: true, items, ms: Math.round(performance.now() - started) }))
        .catch(() => ({ name, ok: false, items: [], ms: Math.round(performance.now() - started) }))
    );
  };

  if (filter === 'all' || filter === 'media') {
    if (apis.tmdbKey) {
      addTask('TMDB', () => searchTMDB(searchTerm, apis, region, signal));
      addTask('TMDB Collections', () => searchTMDBCollections(searchTerm, apis, signal));
    }
    addTask('Franchise Wiki', () => searchWikipediaFranchises(searchTerm, signal));
    if (apis.omdbKey) addTask('OMDb', () => searchOMDb(searchTerm, apis, signal));
    addTask('iTunes Film', () => searchITunes(searchTerm, 'movie', 'Movie', 'media', signal));
    addTask('TVMaze', () => searchTVMaze(searchTerm, signal));
    addTask('Jikan Anime', () => searchJikan(searchTerm, 'anime', signal));
  }

  if (filter === 'all' || filter === 'books') {
    addTask('Google Books', () => searchGoogleBooks(searchTerm, apis, signal));
    addTask('Open Library', () => searchOpenLibrary(searchTerm, signal));
  }

  if (filter === 'all' || filter === 'comics') {
    addTask('Jikan Manga', () => searchJikan(searchTerm, 'manga', signal));
  }

  if (filter === 'all' || filter === 'music') {
    addTask('iTunes Music', () => searchITunes(searchTerm, 'music', 'Music', 'media', signal));
  }

  addTask('Wikipedia', () => searchWikipedia(searchTerm, signal));
  if (apis.googleCseKey && apis.googleCseCx) {
    addTask('Google CSE', () => searchGoogleCSE(searchTerm, apis, signal));
  }

  const settled = await Promise.all(tasks);
  const stats = settled.map(s => ({ engine: s.name, ok: s.ok, count: s.items.length, ms: s.ms }));

  const qLower = searchTerm.toLowerCase();
  const seen = new Map();

  for (const bucket of settled) {
    for (const item of bucket.items) {
      const key = `${item.title.toLowerCase().replace(/[^a-z0-9]/g, '')}_${item.mediaType}`;
      const existing = seen.get(key);
      if (existing) {
        if (item.posterUrl && !existing.posterCandidates.includes(item.posterUrl)) {
          existing.posterCandidates.push(item.posterUrl);
        }
        if (!existing.posterUrl && item.posterUrl) existing.posterUrl = item.posterUrl;
        if (!existing.description && item.description) existing.description = item.description;
        if (!existing.originalLanguage && item.originalLanguage) existing.originalLanguage = item.originalLanguage;
        if (!existing.author && item.author) existing.author = item.author;
        if (!existing.pages && item.pages) existing.pages = item.pages;
        if (existing.genres.length === 0 && item.genres.length > 0) existing.genres = item.genres;
        if (!existing.tmdbId && item.tmdbId) {
          existing.tmdbId = item.tmdbId;
          existing.tmdbType = item.tmdbType;
        }
        if (!existing.tvmazeId && item.tvmazeId) existing.tvmazeId = item.tvmazeId;
      } else {
        seen.set(key, item);
      }
    }
  }

  const scored = Array.from(seen.values()).map(item => {
    const t = item.title.toLowerCase();
    let score = 0;
    if (t === qLower) score += 100;
    else if (t.startsWith(qLower)) score += 60;
    else if (t.includes(qLower)) score += 35;
    if (item.sourceProvider === 'TMDB' || item.sourceProvider === 'TMDB Collection') score += 22;
    if (item.posterUrl) score += 15;
    if (item.description) score += 10;
    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return {
    results: scored.map(s => s.item).slice(0, 28),
    stats
  };
}

// ==========================================================================
// 4. Keyless Wikipedia + Wikidata Enricher (Original Language, Genres, OTT, Cast Photos!)
// ==========================================================================
async function enrichFromWikidata(title, year) {
  const out = { description: '', originalLanguage: '', genres: [], cast: [], ottPlatforms: [] };
  if (!title) return out;

  try {
    const searchQ = year ? `${title} ${year}` : title;
    const wpSearch = await fetchJsonWithTimeout(
      `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(searchQ)}&gsrlimit=3&prop=pageprops|extracts&ppprop=wikibase_item&exintro=1&explaintext=1&exsentences=4&format=json&origin=*`,
      null,
      5000
    );
    const pages = Object.values(wpSearch.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
    const best = pages[0];
    if (!best) return out;
    if (best.extract) out.description = best.extract;

    const qid = best.pageprops?.wikibase_item;
    if (!qid) return out;

    const wdEntity = await fetchJsonWithTimeout(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(qid)}&props=claims&format=json&origin=*`,
      null,
      5000
    );
    const claims = wdEntity.entities?.[qid]?.claims || {};

    const extractIds = (prop, limit = 10) =>
      (claims[prop] || [])
        .map(c => c.mainsnak?.datavalue?.value?.id)
        .filter(Boolean)
        .slice(0, limit);

    const langIds = extractIds('P364', 1);      // Original language
    const genreIds = extractIds('P136', 4);     // Genres
    const castIds = extractIds('P161', 10);     // Cast members
    const distIds = extractIds('P750', 6);      // Distributed by (OTT check)

    const allIds = [...new Set([...langIds, ...genreIds, ...castIds, ...distIds])];
    if (allIds.length === 0) return out;

    const labelsData = await fetchJsonWithTimeout(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(allIds.join('|'))}&props=labels|sitelinks&languages=en&sitefilter=enwiki&format=json&origin=*`,
      null,
      5000
    );
    const entities = labelsData.entities || {};
    const labelOf = (id) => entities[id]?.labels?.en?.value || '';

    if (langIds[0]) out.originalLanguage = formatLanguage(labelOf(langIds[0]));
    out.genres = genreIds.map(labelOf).filter(Boolean);

    const ottSet = new Set();
    distIds.forEach(id => {
      const m = matchOttProviderId(labelOf(id));
      if (m) ottSet.add(m);
    });
    out.ottPlatforms = Array.from(ottSet);

    // Fetch real actor portrait photos from English Wikipedia pageimages in one batch!
    if (castIds.length > 0) {
      const castEntries = castIds
        .map(id => ({
          name: labelOf(id),
          wikiTitle: entities[id]?.sitelinks?.enwiki?.title || labelOf(id)
        }))
        .filter(c => c.name);

      const titlesParam = castEntries.map(c => c.wikiTitle).join('|');
      let photoByTitle = {};
      if (titlesParam) {
        try {
          const imgRes = await fetchJsonWithTimeout(
            `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(titlesParam)}&prop=pageimages&piprop=thumbnail&pithumbsize=180&redirects=1&format=json&origin=*`,
            null,
            5000
          );
          const normMap = {};
          (imgRes.query?.normalized || []).forEach(n => { normMap[n.to] = n.from; });
          (imgRes.query?.redirects || []).forEach(r => { normMap[r.to] = normMap[r.from] || r.from; });
          Object.values(imgRes.query?.pages || {}).forEach(p => {
            if (p.thumbnail?.source) {
              photoByTitle[p.title] = p.thumbnail.source;
              if (normMap[p.title]) photoByTitle[normMap[p.title]] = p.thumbnail.source;
            }
          });
        } catch {
          // Photos optional if Wikipedia rate-limits
        }
      }

      out.cast = castEntries.map(c => ({
        name: c.name,
        role: '',
        photo: photoByTitle[c.wikiTitle] || photoByTitle[c.name] || ''
      }));
    }
  } catch {
    // Non-fatal
  }

  return out;
}

// ==========================================================================
// 5. Full Automatic Metadata Extractor (TMDB -> TVMaze -> OMDb -> Wikidata)
// ==========================================================================
async function enrichFranchiseEntries(item, { apis = {}, region = 'IN' } = {}) {
  const entries = [];
  const seenKeys = new Set();
  const baseTitle = String(item.title || '').replace(/\s+Collection$/i, '').trim();

  const pushEntry = (entry) => {
    const key = `${String(entry.title || '').toLowerCase().replace(/[^a-z0-9]/g, '')}_${entry.entryType || 'Movie'}`;
    if (!entry.title || seenKeys.has(key)) return;
    seenKeys.add(key);
    entries.push({
      id: entry.id || `fe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      title: entry.title,
      year: entry.year || '',
      entryType: entry.entryType || 'Movie',
      posterUrl: entry.posterUrl || '',
      description: entry.description || '',
      genres: Array.isArray(entry.genres) ? entry.genres : [],
      originalLanguage: entry.originalLanguage || '',
      cast: Array.isArray(entry.cast) ? entry.cast : [],
      ottPlatforms: Array.isArray(entry.ottPlatforms) ? entry.ottPlatforms : [],
      tmdbId: entry.tmdbId || null,
      tmdbType: entry.tmdbType || (entry.entryType === 'Show' ? 'tv' : 'movie'),
      tvmazeId: entry.tvmazeId || null,
      sourceUrl: entry.sourceUrl || '',
      isYouTube: Boolean(entry.isYouTube),
      isPlaylist: Boolean(entry.isPlaylist),
      aspectRatio: '2/3',
      posterCrop: { zoom: 100, x: 50, y: 50 }
    });
  };

  let overview = item.description || '';
  let colId = item.tmdbCollectionId || null;

  // If TMDB key exists, resolve collection ID if needed and pull every movie + matching TV shows
  if (apis.tmdbKey) {
    if (!colId && baseTitle) {
      try {
        const cSearch = await fetchJsonWithTimeout(
          `https://api.themoviedb.org/3/search/collection?api_key=${encodeURIComponent(apis.tmdbKey)}&query=${encodeURIComponent(baseTitle)}`,
          null,
          4500
        );
        if (cSearch.results?.[0]?.id) colId = cSearch.results[0].id;
      } catch {}
    }

    if (colId) {
      try {
        const colData = await fetchJsonWithTimeout(
          `https://api.themoviedb.org/3/collection/${colId}?api_key=${encodeURIComponent(apis.tmdbKey)}`,
          null,
          5000
        );
        if (colData.overview && !overview) overview = colData.overview;
        const parts = (colData.parts || []).slice().sort((a, b) =>
          (a.release_date || '9999').localeCompare(b.release_date || '9999')
        );
        parts.forEach(m => {
          pushEntry({
            id: `tmdb_m_${m.id}`,
            title: m.title || m.original_title,
            year: (m.release_date || '').slice(0, 4),
            entryType: 'Movie',
            posterUrl: m.poster_path ? `https://image.tmdb.org/t/p/w780${m.poster_path}` : '',
            description: m.overview || '',
            originalLanguage: formatLanguage(m.original_language),
            tmdbId: m.id,
            tmdbType: 'movie'
          });
        });
      } catch {}
    }

    // Also pull matching TV shows in the same franchise (e.g. Harry Potter TV series)
    if (baseTitle) {
      try {
        const tvData = await fetchJsonWithTimeout(
          `https://api.themoviedb.org/3/search/tv?api_key=${encodeURIComponent(apis.tmdbKey)}&query=${encodeURIComponent(baseTitle)}&include_adult=false`,
          null,
          4500
        );
        const lowerBase = baseTitle.toLowerCase();
        (tvData.results || [])
          .filter(tv => (tv.name || '').toLowerCase().includes(lowerBase))
          .slice(0, 4)
          .forEach(tv => {
            pushEntry({
              id: `tmdb_tv_${tv.id}`,
              title: tv.name,
              year: (tv.first_air_date || '').slice(0, 4),
              entryType: 'Show',
              posterUrl: tv.poster_path ? `https://image.tmdb.org/t/p/w780${tv.poster_path}` : '',
              description: tv.overview || '',
              originalLanguage: formatLanguage(tv.original_language),
              tmdbId: tv.id,
              tmdbType: 'tv'
            });
          });
      } catch {}
    }
  }

  // Keyless fallback (iTunes Movies + TVMaze Shows matching franchise title) if no TMDB entries found
  if (entries.length === 0 && baseTitle) {
    const lowerBase = baseTitle.toLowerCase();
    const [itMovies, tvShows] = await Promise.all([
      searchITunes(baseTitle, 'movie', 'Movie', 'media', null).catch(() => []),
      searchTVMaze(baseTitle, null).catch(() => [])
    ]);
    itMovies
      .filter(m => m.title.toLowerCase().includes(lowerBase))
      .sort((a, b) => (a.year || '9999').localeCompare(b.year || '9999'))
      .forEach(m => pushEntry({ ...m, entryType: 'Movie' }));
    tvShows
      .filter(tv => tv.title.toLowerCase().includes(lowerBase))
      .slice(0, 3)
      .forEach(tv => pushEntry({ ...tv, entryType: 'Show', tvmazeId: tv.tvmazeId }));
  }

  return { entries, overview, tmdbCollectionId: colId };
}

export async function enrichItemDetails(item, { apis = {}, region = 'IN' } = {}) {
  const enriched = {
    ...item,
    cast: Array.isArray(item.cast) ? [...item.cast] : [],
    genres: Array.isArray(item.genres) ? [...item.genres] : [],
    ottPlatforms: Array.isArray(item.ottPlatforms) ? [...item.ottPlatforms] : [],
    franchiseEntries: Array.isArray(item.franchiseEntries) ? [...item.franchiseEntries] : []
  };

  if (enriched.mediaType === 'franchise' || enriched.tmdbCollectionId) {
    const { entries, overview, tmdbCollectionId } = await enrichFranchiseEntries(enriched, { apis, region });
    if (entries.length) enriched.franchiseEntries = entries;
    if (overview && !enriched.description) enriched.description = overview;
    if (tmdbCollectionId) enriched.tmdbCollectionId = tmdbCollectionId;
    return enriched;
  }

  // Step A: If TMDB API key is configured, resolve tmdbId automatically even if item came from another engine
  if (apis.tmdbKey && !enriched.tmdbId && enriched.title && enriched.mediaType !== 'book') {
    try {
      const mRes = await fetchJsonWithTimeout(
        `https://api.themoviedb.org/3/search/multi?api_key=${encodeURIComponent(apis.tmdbKey)}&query=${encodeURIComponent(enriched.title)}&include_adult=false`,
        null,
        4500
      );
      const hit = (mRes.results || []).find(r => r.media_type === 'movie' || r.media_type === 'tv');
      if (hit) {
        enriched.tmdbId = hit.id;
        enriched.tmdbType = hit.media_type;
      }
    } catch {
      // Ignore
    }
  }

  // Step B: TMDB full details (description, genres, original_language, cast WITH PHOTOS, OTT providers)
  if (enriched.tmdbId && apis.tmdbKey) {
    try {
      const type = enriched.tmdbType || 'movie';
      const data = await fetchJsonWithTimeout(
        `https://api.themoviedb.org/3/${type}/${enriched.tmdbId}?api_key=${encodeURIComponent(apis.tmdbKey)}&append_to_response=credits,watch/providers`,
        null,
        5000
      );
      if (data.overview) enriched.description = data.overview;
      if (Array.isArray(data.genres) && data.genres.length) {
        enriched.genres = data.genres.map(g => g.name);
      }
      if (data.original_language) enriched.originalLanguage = formatLanguage(data.original_language);
      if (type === 'movie') {
        if (data.runtime) enriched.runtime = Number(data.runtime);
      } else {
        if (data.number_of_seasons) enriched.seasons = Number(data.number_of_seasons);
        if (data.number_of_episodes) enriched.episodes = Number(data.number_of_episodes);
        const epRun = (Array.isArray(data.episode_run_time) && data.episode_run_time.length)
          ? data.episode_run_time[0]
          : (data.last_episode_to_air?.runtime || data.next_episode_to_air?.runtime || null);
        if (epRun) enriched.episodeRuntime = Number(epRun);
      }
      if (data.credits?.cast?.length) {
        enriched.cast = data.credits.cast.slice(0, 12).map(c => ({
          name: c.name,
          role: c.character || '',
          photo: c.profile_path ? `https://image.tmdb.org/t/p/w185${c.profile_path}` : ''
        }));
      }
      const provData = data['watch/providers']?.results?.[region] || data['watch/providers']?.results?.US;
      if (provData) {
        const allProvs = [
          ...(provData.flatrate || []),
          ...(provData.free || []),
          ...(provData.ads || [])
        ];
        const ottSet = new Set(enriched.ottPlatforms || []);
        allProvs.forEach(p => {
          const matched = matchOttProviderId(p.provider_name);
          if (matched) ottSet.add(matched);
        });
        enriched.ottPlatforms = Array.from(ottSet);
      }
    } catch {
      // Non-fatal
    }
  }

  // Step C: TVMaze cast WITH PHOTOS + seasons/episodes/runtime (keyless!)
  if (enriched.tvmazeId && (enriched.cast.length === 0 || !enriched.seasons || !enriched.episodes)) {
    try {
      const showData = await fetchJsonWithTimeout(
        `https://api.tvmaze.com/shows/${enriched.tvmazeId}?embed[]=cast&embed[]=seasons&embed[]=episodes`,
        null,
        5000
      );
      if (showData) {
        if (!enriched.episodeRuntime && (showData.averageRuntime || showData.runtime)) {
          enriched.episodeRuntime = Number(showData.averageRuntime || showData.runtime);
        }
        const seasonsArr = showData._embedded?.seasons;
        const episodesArr = showData._embedded?.episodes;
        if (!enriched.seasons && Array.isArray(seasonsArr) && seasonsArr.length) {
          enriched.seasons = seasonsArr.length;
        }
        if (!enriched.episodes && Array.isArray(episodesArr) && episodesArr.length) {
          enriched.episodes = episodesArr.length;
        }
        const castData = showData._embedded?.cast;
        if (enriched.cast.length === 0 && Array.isArray(castData)) {
          enriched.cast = castData.slice(0, 12).map(c => ({
            name: c.person?.name || '',
            role: c.character?.name || '',
            photo: c.person?.image?.medium || c.person?.image?.original || ''
          })).filter(c => c.name);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // Step D: OMDb enrichment (if key configured — also pulls Runtime & totalSeasons)
  if (apis.omdbKey && (enriched.imdbId || (!enriched.runtime && !enriched.episodeRuntime && enriched.title && enriched.mediaType !== 'book'))) {
    try {
      const qParam = enriched.imdbId
        ? `i=${encodeURIComponent(enriched.imdbId)}`
        : `t=${encodeURIComponent(enriched.title)}${enriched.year ? `&y=${encodeURIComponent(enriched.year)}` : ''}`;
      const data = await fetchJsonWithTimeout(
        `https://www.omdbapi.com/?apikey=${encodeURIComponent(apis.omdbKey)}&${qParam}&plot=full`,
        null,
        4500
      );
      if (data && data.Response !== 'False') {
        if (data.Plot && data.Plot !== 'N/A' && !enriched.description) enriched.description = data.Plot;
        if (data.Genre && data.Genre !== 'N/A' && !enriched.genres.length) {
          enriched.genres = data.Genre.split(',').map(s => s.trim());
        }
        if (data.Language && data.Language !== 'N/A' && !enriched.originalLanguage) {
          enriched.originalLanguage = data.Language.split(',')[0].trim();
        }
        const mins = parseMinutesFromDuration(data.Runtime);
        if (data.Type === 'series') {
          if (mins && !enriched.episodeRuntime) enriched.episodeRuntime = mins;
          if (data.totalSeasons && data.totalSeasons !== 'N/A' && !enriched.seasons) {
            enriched.seasons = Number(data.totalSeasons);
          }
        } else if (mins && !enriched.runtime) {
          enriched.runtime = mins;
        }
      }
    } catch {
      // Non-fatal
    }
  }

  // Step E: Keyless Wikipedia + Wikidata automatic extractor for any missing language, description, genres, OTT, or cast photos!
  const needsAutoExtract =
    !enriched.isYouTube &&
    enriched.mediaType !== 'book' &&
    (!enriched.originalLanguage || !enriched.description || enriched.cast.length === 0 || enriched.genres.length === 0);

  if (needsAutoExtract && enriched.title) {
    const wd = await enrichFromWikidata(enriched.title, enriched.year);
    if (!enriched.description && wd.description) enriched.description = wd.description;
    if (!enriched.originalLanguage && wd.originalLanguage) enriched.originalLanguage = wd.originalLanguage;
    if (enriched.genres.length === 0 && wd.genres.length) enriched.genres = wd.genres;
    if (enriched.cast.length === 0 && wd.cast.length) enriched.cast = wd.cast;
    if (wd.ottPlatforms.length) {
      const ottSet = new Set([...enriched.ottPlatforms, ...wd.ottPlatforms]);
      enriched.ottPlatforms = Array.from(ottSet);
    }
  }

  return enriched;
}
