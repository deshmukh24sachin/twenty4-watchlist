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

const INDIAN_LANGUAGES = new Set([
  'hindi', 'tamil', 'telugu', 'malayalam', 'kannada', 'marathi', 'bengali', 'punjabi', 'gujarati', 'urdu'
]);

function normalizeSearchText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactKey(str) {
  return normalizeSearchText(str).replace(/\s+/g, '');
}

function stripLeadingArticle(normStr) {
  return normStr.replace(/^(?:the|a|an)\s+/, '').trim();
}

function parseSearchQuery(raw) {
  const trimmed = String(raw || '').trim();
  // Extract trailing year like "rockstar 2011" or "rockstar (2011)", but preserve pure-year titles like "1917" or "2012"
  const m = trimmed.match(/^(.+?)\s*(?:\(\s*((?:19|20)\d{2})\s*\)|((?:19|20)\d{2}))\s*$/);
  if (m) {
    const candidateTitle = m[1].replace(/[\-:,]+$/, '').trim();
    const candidateYear = m[2] || m[3] || '';
    if (candidateTitle.length >= 2 && /[a-zA-Z]/.test(candidateTitle)) {
      return { cleanQuery: candidateTitle, yearHint: candidateYear, rawQuery: trimmed };
    }
  }
  return { cleanQuery: trimmed, yearHint: '', rawQuery: trimmed };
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
      const parts = u.pathname.split('/').filter(Boolean);
      const tmdbDirectType = parts[0] === 'tv' ? 'tv' : 'movie';
      const slug = parts[1] || '';
      const idMatch = slug.match(/^(\d+)/);
      extractedQuery = decodeURIComponent(slug.replace(/^\d+-?/, '')).replace(/-/g, ' ').trim();
      if (idMatch) {
        return {
          isUrl: true,
          isYouTube: false,
          isPlaylist: false,
          isSearchableShareUrl: true,
          tmdbDirectId: Number(idMatch[1]),
          tmdbDirectType,
          extractedQuery: extractedQuery || slug,
          url: rawUrl,
          host
        };
      }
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

function mapTMDBRecord(r, tmdbType, region) {
  const poster = r.poster_path ? `https://image.tmdb.org/t/p/w780${r.poster_path}` : '';
  const genreIds = Array.isArray(r.genre_ids)
    ? r.genre_ids
    : (Array.isArray(r.genres) ? r.genres.map(g => g.id) : []);
  const isDoc = genreIds.includes(99);
  const isAnime = genreIds.includes(16) && String(r.original_language || '').toLowerCase() === 'ja';
  const subtype = isDoc ? 'documentary' : (isAnime ? 'anime' : (tmdbType === 'tv' ? 'tv' : 'movie'));
  const category = isDoc
    ? 'Documentary'
    : isAnime
      ? (tmdbType === 'movie' ? 'Anime Movie' : 'Anime')
      : (tmdbType === 'tv' ? 'TV Show' : 'Movie');
  const suggestedTabId = isDoc
    ? 'documentaries'
    : isAnime
      ? 'anime'
      : (tmdbType === 'tv' ? 'shows' : 'movies');

  return {
    id: `tmdb_${tmdbType}_${r.id}`,
    tmdbId: r.id,
    tmdbType,
    subtype,
    title: r.title || r.name || 'Untitled',
    originalTitle: r.original_title || r.original_name || '',
    year: (r.release_date || r.first_air_date || '').slice(0, 4),
    category,
    mediaType: 'media',
    suggestedTabId,
    sourceProvider: 'TMDB',
    posterUrl: poster,
    posterCandidates: poster ? [poster] : [],
    aspectRatio: '2/3',
    description: r.overview || '',
    genres: Array.isArray(r.genres) ? r.genres.map(g => g.name).filter(Boolean) : [],
    originalLanguage: formatLanguage(r.original_language),
    popularity: Number(r.popularity || 0),
    voteCount: Number(r.vote_count || 0),
    voteAverage: Number(r.vote_average || 0),
    cast: [],
    ottPlatforms: [],
    region
  };
}

async function fetchTMDBDirectItem(tmdbId, tmdbType, apis, region, signal) {
  if (!apis.tmdbKey || !tmdbId) return [];
  const data = await fetchJsonWithTimeout(
    `https://api.themoviedb.org/3/${tmdbType}/${encodeURIComponent(tmdbId)}?api_key=${encodeURIComponent(apis.tmdbKey)}`,
    signal
  );
  if (!data || !data.id) return [];
  const mapped = mapTMDBRecord(data, tmdbType, region);
  mapped.isDirectMatch = true;
  return [mapped];
}

async function searchTMDBMovies(q, yearHint, apis, region, signal) {
  if (!apis.tmdbKey) return [];
  const base = `https://api.themoviedb.org/3/search/movie?api_key=${encodeURIComponent(apis.tmdbKey)}&query=${encodeURIComponent(q)}&include_adult=false`;
  let results = [];
  if (yearHint) {
    const dated = await fetchJsonWithTimeout(`${base}&year=${encodeURIComponent(yearHint)}`, signal);
    results = dated.results || [];
  }
  if (results.length < 4) {
    const broad = await fetchJsonWithTimeout(base, signal);
    const seenIds = new Set(results.map(r => r.id));
    for (const r of (broad.results || [])) {
      if (!seenIds.has(r.id)) {
        seenIds.add(r.id);
        results.push(r);
      }
    }
  }
  return results.slice(0, 14).map(r => mapTMDBRecord(r, 'movie', region));
}

async function searchTMDBShows(q, yearHint, apis, region, signal) {
  if (!apis.tmdbKey) return [];
  const base = `https://api.themoviedb.org/3/search/tv?api_key=${encodeURIComponent(apis.tmdbKey)}&query=${encodeURIComponent(q)}&include_adult=false`;
  let results = [];
  if (yearHint) {
    const dated = await fetchJsonWithTimeout(`${base}&first_air_date_year=${encodeURIComponent(yearHint)}`, signal);
    results = dated.results || [];
  }
  if (results.length < 3) {
    const broad = await fetchJsonWithTimeout(base, signal);
    const seenIds = new Set(results.map(r => r.id));
    for (const r of (broad.results || [])) {
      if (!seenIds.has(r.id)) {
        seenIds.add(r.id);
        results.push(r);
      }
    }
  }
  return results.slice(0, 10).map(r => mapTMDBRecord(r, 'tv', region));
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
      subtype: 'franchise',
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
        subtype: 'franchise',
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

async function searchOMDb(q, yearHint, apis, signal) {
  if (!apis.omdbKey) return [];
  const base = `https://www.omdbapi.com/?apikey=${encodeURIComponent(apis.omdbKey)}&s=${encodeURIComponent(q)}`;
  let list = [];
  if (yearHint) {
    const dated = await fetchJsonWithTimeout(`${base}&y=${encodeURIComponent(yearHint)}`, signal);
    if (Array.isArray(dated.Search)) list = dated.Search;
  }
  if (list.length < 4) {
    const broad = await fetchJsonWithTimeout(base, signal);
    const seenIds = new Set(list.map(r => r.imdbID));
    for (const r of (broad.Search || [])) {
      if (!seenIds.has(r.imdbID)) {
        seenIds.add(r.imdbID);
        list.push(r);
      }
    }
  }
  return list.slice(0, 8).map(r => {
    const poster = r.Poster && r.Poster !== 'N/A' ? r.Poster : '';
    const isSeries = r.Type === 'series';
    const cleanYear = String(r.Year || '').match(/\d{4}/)?.[0] || '';
    return {
      id: `omdb_${r.imdbID}`,
      imdbId: r.imdbID,
      subtype: isSeries ? 'tv' : 'movie',
      title: r.Title,
      year: cleanYear,
      category: isSeries ? 'TV Series' : 'Movie',
      mediaType: 'media',
      suggestedTabId: isSeries ? 'shows' : 'movies',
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
    const isMusic = mediaParam === 'music';
    const subtype = isMusic ? 'music' : (isDoc ? 'documentary' : (mediaParam === 'tvShow' ? 'tv' : 'movie'));
    const suggestedTabId = isMusic
      ? 'intellect'
      : isDoc
        ? 'documentaries'
        : mediaParam === 'tvShow'
          ? 'shows'
          : 'movies';
    return {
      id: `itunes_${mediaParam}_${r.trackId || r.collectionId || Math.random()}`,
      subtype,
      title: r.trackName || r.collectionName || 'Untitled',
      year: (r.releaseDate || '').slice(0, 4),
      category: isDoc ? 'Documentary' : categoryLabel,
      mediaType: isMusic ? 'music' : mediaType,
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
      subtype: isDoc ? 'documentary' : 'tv',
      title: show.name,
      year: (show.premiered || '').slice(0, 4),
      category: isDoc ? 'Documentary' : (show.type || 'TV Show'),
      voteAverage: Number(show.rating?.average || 0),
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
      subtype: 'book',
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
      subtype: 'book',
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
      subtype: isManga ? 'comic' : 'anime',
      title: entry.title_english || entry.title || 'Untitled',
      originalTitle: entry.title || '',
      year: entry.year ? String(entry.year) : (entry.published?.prop?.from?.year ? String(entry.published.prop.from.year) : ''),
      category: isManga ? 'Manga / Comic' : (entry.type || 'Anime'),
      popularity: Number(entry.members ? Math.log10(1 + entry.members) * 20 : 0),
      voteCount: Number(entry.scored_by || 0),
      voteAverage: Number(entry.score || 0),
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
      const extract = p.extract || '';
      const isDoc = /documentary/i.test(extract);
      const isShow = /television series|tv series|miniseries|web series/i.test(extract);
      const isFilm = /\b(?:film|movie)\b/i.test(extract) && !isShow;
      const yearMatch = extract.match(/\b((?:19|20)\d{2})\b/);
      const subtype = isDoc ? 'documentary' : (isShow ? 'tv' : (isFilm ? 'movie' : 'web'));
      return {
        id: `wiki_${p.pageid}`,
        wikiTitle: p.title,
        subtype,
        title: p.title,
        year: (isFilm || isShow || isDoc) && yearMatch ? yearMatch[1] : '',
        category: isDoc ? 'Documentary (Wiki)' : isShow ? 'TV Show (Wiki)' : isFilm ? 'Film (Wiki)' : 'Universal / Wiki',
        mediaType: subtype === 'web' ? 'text' : 'media',
        suggestedTabId: isDoc ? 'documentaries' : isShow ? 'shows' : isFilm ? 'movies' : 'intellect',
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
      subtype: 'web',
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
function getSubtypeGroup(item) {
  const st = item.subtype || '';
  if (st) return st;
  if (item.mediaType === 'franchise') return 'franchise';
  if (item.mediaType === 'book') return 'book';
  if (item.mediaType === 'comic') return 'comic';
  if (item.mediaType === 'music') return 'music';
  if (item.suggestedTabId === 'shows') return 'tv';
  if (item.suggestedTabId === 'anime') return 'anime';
  if (item.suggestedTabId === 'documentaries') return 'documentary';
  if (item.mediaType === 'text') return 'web';
  return 'movie';
}

function getProviderAuthority(provider) {
  switch (provider) {
    case 'TMDB': return 100;
    case 'TMDB Collection': return 95;
    case 'OMDb': return 80;
    case 'TVMaze': return 78;
    case 'Jikan': return 78;
    case 'iTunes': return 65;
    case 'Google Books': return 62;
    case 'Open Library': return 58;
    case 'Franchise · Wiki': return 50;
    case 'Google CSE': return 30;
    case 'Wikipedia': return 25;
    default: return 40;
  }
}

function scoreSearchResult(item, { normQ, strippedQ, qTokens, yearHint, region, filter }) {
  const normT = normalizeSearchText(item.title);
  const strippedT = stripLeadingArticle(normT);
  const normOrig = item.originalTitle ? normalizeSearchText(item.originalTitle) : '';
  const subtype = getSubtypeGroup(item);

  let titleScore = 0;
  if (item.isDirectMatch) {
    titleScore = 240;
  } else if (normT === normQ || (normOrig && normOrig === normQ)) {
    titleScore = 145;
  } else if (strippedT && strippedQ && strippedT === strippedQ) {
    titleScore = 132;
  } else if (normT.startsWith(normQ) || (normOrig && normOrig.startsWith(normQ))) {
    titleScore = 92;
  } else if (strippedT && strippedQ && strippedT.startsWith(strippedQ)) {
    titleScore = 84;
  } else if (qTokens.length > 0) {
    const titleWords = new Set(normT.split(' ').filter(Boolean));
    const origWords = normOrig ? new Set(normOrig.split(' ').filter(Boolean)) : new Set();
    let exactWords = 0;
    let partialWords = 0;
    for (const tok of qTokens) {
      if (titleWords.has(tok) || origWords.has(tok)) exactWords++;
      else if (normT.includes(tok) || (normOrig && normOrig.includes(tok))) partialWords++;
    }
    if (exactWords === qTokens.length) titleScore = 74;
    else if (exactWords + partialWords === qTokens.length) titleScore = 54;
    else if (exactWords > 0) titleScore = Math.round((exactWords / qTokens.length) * 46);
    else if (normT.includes(normQ)) titleScore = 34;
    else if (partialWords > 0) titleScore = Math.round((partialWords / qTokens.length) * 24);
  }

  let score = titleScore;

  // Year hint boost (e.g., "rockstar 2011")
  if (yearHint && item.year) {
    const yNum = Number(item.year);
    const hNum = Number(yearHint);
    if (item.year === yearHint) score += 115;
    else if (yNum && hNum && Math.abs(yNum - hNum) === 1) score += 35;
  }

  // Watchlist-first provider authority
  if (item.sourceProvider === 'TMDB') score += 48;
  else if (item.sourceProvider === 'TMDB Collection') score += 42;
  else if (item.sourceProvider === 'OMDb' || item.sourceProvider === 'TVMaze' || item.sourceProvider === 'Jikan') score += 34;
  else if (item.sourceProvider === 'iTunes') score += (subtype === 'music' ? (filter === 'music' ? 42 : 4) : 22);
  else if (item.sourceProvider === 'Google Books' || item.sourceProvider === 'Open Library') score += (filter === 'books' ? 42 : 18);
  else if (item.sourceProvider === 'Franchise · Wiki') score += 16;
  else if (item.sourceProvider === 'Google CSE') score += 6;
  else if (item.sourceProvider === 'Wikipedia') score += (subtype === 'web' ? 2 : 10);

  // Popularity & vote_count logarithmic boost (separates real movies/shows from 0-vote stubs)
  const vc = Number(item.voteCount || 0);
  const pop = Number(item.popularity || 0);
  if (vc > 0 || pop > 0) {
    const popBoost = Math.min(38, Math.log10(1 + vc) * 9.5 + Math.log10(1 + pop) * 5.5);
    score += popBoost;
  } else if (item.sourceProvider === 'TMDB' && !item.posterUrl) {
    score -= 14;
  }

  // Metadata richness
  if (item.posterUrl) score += 14;
  if (item.description) score += 6;
  if (item.year) score += 4;

  // Gentle regional cinema tie-breaker for strong title matches
  if (region === 'IN' && titleScore >= 70 && INDIAN_LANGUAGES.has(String(item.originalLanguage || '').toLowerCase())) {
    score += 10;
  }

  return score;
}

export async function runParallelSearch(query, { filter = 'all', apis = {}, region = 'IN', signal } = {}) {
  const trimmed = String(query || '').trim();
  if (!trimmed) return { results: [], stats: [] };

  let searchTerm = trimmed;
  let directTmdb = null;
  const urlInfo = detectDirectUrl(trimmed);
  if (urlInfo) {
    if (urlInfo.isSearchableShareUrl && urlInfo.extractedQuery) {
      searchTerm = urlInfo.extractedQuery;
      if (urlInfo.tmdbDirectId && urlInfo.tmdbDirectType) {
        directTmdb = { id: urlInfo.tmdbDirectId, type: urlInfo.tmdbDirectType };
      }
    } else {
      const urlItem = await resolveUrlResult(urlInfo, signal);
      return {
        results: [urlItem],
        stats: [{ engine: urlInfo.isYouTube ? 'YouTube' : 'Direct URL', ok: true, count: 1 }]
      };
    }
  }

  const { cleanQuery, yearHint } = parseSearchQuery(searchTerm);
  const effectiveQuery = cleanQuery || searchTerm;

  const tasks = [];
  const addTask = (name, fn) => {
    const started = performance.now();
    tasks.push(
      fn()
        .then(items => ({ name, ok: true, items, ms: Math.round(performance.now() - started) }))
        .catch(() => ({ name, ok: false, items: [], ms: Math.round(performance.now() - started) }))
    );
  };

  if (directTmdb && apis.tmdbKey) {
    addTask('TMDB Direct', () => fetchTMDBDirectItem(directTmdb.id, directTmdb.type, apis, region, signal));
  }

  if (filter === 'all' || filter === 'media') {
    if (apis.tmdbKey) {
      addTask('TMDB Movies', () => searchTMDBMovies(effectiveQuery, yearHint, apis, region, signal));
      addTask('TMDB Shows', () => searchTMDBShows(effectiveQuery, yearHint, apis, region, signal));
      addTask('TMDB Collections', () => searchTMDBCollections(effectiveQuery, apis, signal));
    }
    addTask('Franchise Wiki', () => searchWikipediaFranchises(effectiveQuery, signal));
    if (apis.omdbKey) addTask('OMDb', () => searchOMDb(effectiveQuery, yearHint, apis, signal));
    addTask('iTunes Film', () => searchITunes(effectiveQuery, 'movie', 'Movie', 'media', signal));
    addTask('TVMaze', () => searchTVMaze(effectiveQuery, signal));
    addTask('Jikan Anime', () => searchJikan(effectiveQuery, 'anime', signal));
  }

  if (filter === 'all' || filter === 'books') {
    addTask('Google Books', () => searchGoogleBooks(effectiveQuery, apis, signal));
    addTask('Open Library', () => searchOpenLibrary(effectiveQuery, signal));
  }

  if (filter === 'all' || filter === 'comics') {
    addTask('Jikan Manga', () => searchJikan(effectiveQuery, 'manga', signal));
  }

  if (filter === 'all' || filter === 'music') {
    addTask('iTunes Music', () => searchITunes(effectiveQuery, 'music', 'Music', 'music', signal));
  }

  addTask('Wikipedia', () => searchWikipedia(effectiveQuery, signal));
  if (apis.googleCseKey && apis.googleCseCx) {
    addTask('Google CSE', () => searchGoogleCSE(effectiveQuery, apis, signal));
  }

  const settled = await Promise.all(tasks);
  const stats = settled.map(s => ({ engine: s.name, ok: s.ok, count: s.items.length, ms: s.ms }));

  // Flatten and sort by provider authority BEFORE deduplication so TMDB/OMDb/TVMaze/Jikan win primary records
  const allItems = [];
  for (const bucket of settled) {
    for (const item of bucket.items) {
      allItems.push(item);
    }
  }
  allItems.sort((a, b) => {
    const authDiff = getProviderAuthority(b.sourceProvider) - getProviderAuthority(a.sourceProvider);
    if (authDiff !== 0) return authDiff;
    return Number(b.voteCount || 0) - Number(a.voteCount || 0);
  });

  const seen = new Map();
  const byTitleSubtype = new Map();

  for (const item of allItems) {
    const normKeyTitle = compactKey(item.title);
    if (!normKeyTitle) continue;
    const subtype = getSubtypeGroup(item);
    const yearKey = item.year || 'noyear';

    // Exact match key: title + subtype + year (prevents Rockstar 2011 Movie colliding with Rockstar 2005 TV Show or Nickelback Music!)
    const exactKey = `${normKeyTitle}_${subtype}_${yearKey}`;
    let existing = seen.get(exactKey);

    // If same provider+tmdbId already exists (e.g., TMDB Direct + TMDB Movies), merge by tmdbId
    if (!existing && item.tmdbId) {
      for (const candidate of seen.values()) {
        if (candidate.tmdbId === item.tmdbId && candidate.tmdbType === item.tmdbType) {
          existing = candidate;
          break;
        }
      }
    }

    // Yearless secondary record (e.g. Wiki film stub without year) merges ONLY if uniquely 1 dated match exists for same title+subtype
    if (!existing && yearKey === 'noyear' && subtype !== 'web') {
      const bucketList = byTitleSubtype.get(`${normKeyTitle}_${subtype}`) || [];
      if (bucketList.length === 1) {
        existing = bucketList[0];
      }
    }

    if (existing) {
      if (item.posterUrl && !existing.posterCandidates.includes(item.posterUrl)) {
        existing.posterCandidates.push(item.posterUrl);
      }
      if (!existing.posterUrl && item.posterUrl) existing.posterUrl = item.posterUrl;
      if (!existing.description && item.description) existing.description = item.description;
      if (!existing.originalLanguage && item.originalLanguage) existing.originalLanguage = item.originalLanguage;
      // Only fill author for books/comics/music (never let an unrelated source attach a musician to a movie/show!)
      if (!existing.author && item.author && (subtype === 'book' || subtype === 'comic' || subtype === 'music')) {
        existing.author = item.author;
      }
      if (!existing.pages && item.pages) existing.pages = item.pages;
      if ((!existing.genres || existing.genres.length === 0) && item.genres && item.genres.length > 0) {
        existing.genres = item.genres;
      }
      if (!existing.tmdbId && item.tmdbId) {
        existing.tmdbId = item.tmdbId;
        existing.tmdbType = item.tmdbType;
      }
      if (!existing.imdbId && item.imdbId) existing.imdbId = item.imdbId;
      if (!existing.tvmazeId && item.tvmazeId) existing.tvmazeId = item.tvmazeId;
      if (!existing.voteCount && item.voteCount) existing.voteCount = item.voteCount;
      if (!existing.voteAverage && item.voteAverage) existing.voteAverage = item.voteAverage;
      if (!existing.popularity && item.popularity) existing.popularity = item.popularity;
      if (item.isDirectMatch) existing.isDirectMatch = true;
    } else {
      seen.set(exactKey, item);
      const tsKey = `${normKeyTitle}_${subtype}`;
      if (!byTitleSubtype.has(tsKey)) byTitleSubtype.set(tsKey, []);
      byTitleSubtype.get(tsKey).push(item);
    }
  }

  const normQ = normalizeSearchText(effectiveQuery);
  const strippedQ = stripLeadingArticle(normQ);
  const qTokens = normQ.split(' ').filter(Boolean);

  const scored = Array.from(seen.values()).map(item => ({
    item,
    score: scoreSearchResult(item, { normQ, strippedQ, qTokens, yearHint, region, filter })
  }));

  scored.sort((a, b) => b.score - a.score);
  return {
    results: scored.map(s => s.item).slice(0, 40),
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
