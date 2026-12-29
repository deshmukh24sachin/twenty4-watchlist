// ==========================================================================
// twenty4 — Core Configuration, Default Tabs, Genres, Ratings & Language Maps
// ==========================================================================

export const STORAGE_KEY = 'cineglow_watchlist_v1';

export const ASPECT_RATIOS = [
  { id: '2/3',  label: 'Poster (2:3)' },
  { id: '16/9', label: 'Thumbnail (16:9)' },
  { id: '1/1',  label: 'Square (1:1)' },
  { id: '4/5',  label: 'Portrait (4:5)' }
];

export const DEFAULT_TABS = [
  {
    id: 'movies',
    name: 'Movies',
    type: 'media',
    hasSubTabs: false,
    subTabs: []
  },
  {
    id: 'shows',
    name: 'Shows',
    type: 'media',
    hasSubTabs: false,
    subTabs: []
  },
  {
    id: 'documentaries',
    name: 'Documentaries',
    type: 'media',
    hasSubTabs: false,
    subTabs: []
  },
  {
    id: 'franchise',
    name: 'Franchise',
    type: 'franchise',
    hasSubTabs: false,
    subTabs: []
  },
  {
    id: 'anime',
    name: 'Anime',
    type: 'media',
    hasSubTabs: false,
    subTabs: []
  },
  {
    id: 'books',
    name: 'Books',
    type: 'book',
    hasSubTabs: false,
    subTabs: []
  },
  {
    id: 'intellect',
    name: 'Intellect',
    type: 'text',
    hasSubTabs: true,
    subTabs: [
      { id: 'general', name: 'General' },
      { id: 'lectures', name: 'Lectures' },
      { id: 'playlists', name: 'Playlists' }
    ]
  },
  {
    id: 'comics',
    name: 'Comics',
    type: 'comic',
    hasSubTabs: false,
    subTabs: []
  }
];

// Pre-seeded from user's Notion database Category tags (editable in Settings -> Genres)
export const DEFAULT_CUSTOM_GENRES = [
  'Action',
  'Adult',
  'Adventure',
  'Based On Book',
  'Based on Comic',
  'Beyond Right/Wrong',
  'Biopic',
  'Business',
  'Calm',
  'Controversial',
  'Crazy',
  'Crime/Investigation',
  'Cult Classic',
  'Disturbing',
  'Drama',
  'Family',
  'Fantasy',
  'Feel Good',
  'Franchise',
  'Friends',
  'Gangster',
  'Heartbreak',
  'Horror',
  'Humour',
  'Lesson',
  'Love Story',
  'Melancholy',
  'Motivation',
  'Musical',
  'Mystery',
  'Mythological',
  'ONE GO',
  'Period Drama',
  'Psychological',
  'Raw',
  'Rom-Com',
  'Sci-Fi',
  'Siblings',
  'Sitcom',
  'Situationship',
  'Slow Burn',
  'Sport',
  'Standup',
  'Supernatural',
  'Teenage',
  'Thriller',
  'Time Travel',
  'True Story',
  'Vampire',
  'Visual Masterpiece',
  'War',
  'Wholesome',
  "Women Empower't",
  'Workplace Drama',
  'Zombie'
];

// Pluggable Rating System (strict rank order: LTL > Cinema > Go for it; customizable in Settings -> Ratings)
export const DEFAULT_RATING_SYSTEM = {
  name: 'Tier Rating',
  tiers: [
    { id: 'ltl',       label: 'LTL',       rank: 3, color: '#f59e0b' },
    { id: 'cinema',    label: 'Cinema',    rank: 2, color: '#e11d48' },
    { id: 'go_for_it', label: 'Go for it', rank: 1, color: '#38bdf8' }
  ]
};

export const DEFAULT_SETTINGS = {
  uiVersion: 'v1',
  transitionPreset: 'fade-slide',
  quickJumpEnabled: true,
  defaultHdSharpen: true,
  defaultThemeGrade: false,
  cardSize: 'medium',
  region: 'IN',
  customGenres: [...DEFAULT_CUSTOM_GENRES],
  ratingSystem: {
    name: DEFAULT_RATING_SYSTEM.name,
    tiers: DEFAULT_RATING_SYSTEM.tiers.map(t => ({ ...t }))
  },
  apis: {
    tmdbKey: '',
    omdbKey: '',
    googleCseKey: '',
    googleCseCx: '',
    googleBooksKey: ''
  }
};

// Minimal OTT platform icon definitions (icons only, no text labels)
export const OTT_PLATFORMS = [
  { id: 'netflix',     name: 'Netflix',          short: 'N',   color: '#E50914', bg: '#1a0608', match: ['netflix'] },
  { id: 'prime',       name: 'Prime Video',      short: 'P',   color: '#00A8E1', bg: '#05161f', match: ['amazon prime', 'prime video', 'amazon video'] },
  { id: 'hotstar',     name: 'Disney+ Hotstar',  short: 'D+',  color: '#3B82F6', bg: '#071326', match: ['disney', 'hotstar', 'jiohotstar'] },
  { id: 'appletv',     name: 'Apple TV+',        short: 'TV', color: '#F5F5F7', bg: '#18181b', match: ['apple tv'] },
  { id: 'max',         name: 'Max / HBO',        short: 'MAX', color: '#60A5FA', bg: '#091026', match: ['max', 'hbo'] },
  { id: 'youtube',     name: 'YouTube',          short: '▶',   color: '#FF0000', bg: '#1f0606', match: ['youtube'] },
  { id: 'mubi',        name: 'MUBI',             short: 'M',   color: '#E2E8F0', bg: '#111827', match: ['mubi'] },
  { id: 'crunchyroll', name: 'Crunchyroll',      short: 'CR',  color: '#F47521', bg: '#211005', match: ['crunchyroll'] },
  { id: 'hulu',        name: 'Hulu',             short: 'h',   color: '#1CE783', bg: '#051f12', match: ['hulu'] },
  { id: 'jiocinema',   name: 'JioCinema',        short: 'JC',  color: '#EC4899', bg: '#210715', match: ['jiocinema', 'jio cinema'] },
  { id: 'sonyliv',     name: 'SonyLIV',          short: 'SL',  color: '#FACC15', bg: '#1f1a05', match: ['sonyliv', 'sony liv'] },
  { id: 'zee5',        name: 'ZEE5',             short: 'Z5',  color: '#C084FC', bg: '#1a0b24', match: ['zee5'] }
];

export const LANGUAGE_NAMES = {
  en: 'English', hi: 'Hindi', ja: 'Japanese', ko: 'Korean', fr: 'French',
  es: 'Spanish', de: 'German', it: 'Italian', zh: 'Chinese', cn: 'Cantonese',
  ru: 'Russian', pt: 'Portuguese', ta: 'Tamil', te: 'Telugu', ml: 'Malayalam',
  kn: 'Kannada', mr: 'Marathi', bn: 'Bengali', fa: 'Persian', ar: 'Arabic',
  sv: 'Swedish', da: 'Danish', no: 'Norwegian', pl: 'Polish', tr: 'Turkish',
  th: 'Thai', id: 'Indonesian', nl: 'Dutch', as: 'Assamese', pa: 'Punjabi'
};

export function formatLanguage(code) {
  if (!code) return '';
  const clean = String(code).trim();
  const lower = clean.toLowerCase();
  return LANGUAGE_NAMES[lower] || clean.charAt(0).toUpperCase() + clean.slice(1);
}

export function matchOttProviderId(providerName) {
  if (!providerName) return null;
  const lower = providerName.toLowerCase();
  for (const ott of OTT_PLATFORMS) {
    if (ott.match.some(m => lower.includes(m))) return ott.id;
  }
  return null;
}

export function defaultAspectRatioForItem(item) {
  if (item && item.isYouTube) return '16/9';
  return '2/3';
}

export function getRatingTiers(ratingSystem) {
  const tiers = ratingSystem && Array.isArray(ratingSystem.tiers) && ratingSystem.tiers.length
    ? ratingSystem.tiers
    : DEFAULT_RATING_SYSTEM.tiers;
  return [...tiers].sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));
}

export function getRatingTier(ratingId, ratingSystem) {
  if (!ratingId) return null;
  const tiers = getRatingTiers(ratingSystem);
  const clean = String(ratingId).trim().toLowerCase();
  return tiers.find(t => t.id.toLowerCase() === clean || t.label.toLowerCase() === clean) || null;
}

export function normalizeRatingId(rawValue, ratingSystem) {
  const clean = String(rawValue || '').trim();
  if (!clean) return '';
  const found = getRatingTier(clean, ratingSystem);
  if (found) return found.id;
  // Normalize whitespace / casing variants (e.g. "Go For It" -> "go_for_it")
  const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const bySlug = getRatingTiers(ratingSystem).find(t => t.id === slug);
  return bySlug ? bySlug.id : '';
}
