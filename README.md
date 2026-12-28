# twenty4 (24) — Modular Watchlist Foundation

A zero-build, multi-file web application foundation designed for free hosting on **GitHub Pages** with `localStorage` persistence, parallel multi-source search, interactive poster cropping, expandable media details, sub-tabs, and a pluggable UI/animation architecture.

## Free GitHub Pages Hosting (No Build Step Required)

1. Create a new public repository on GitHub (e.g., `twenty4`).
2. Upload all files and folders (`index.html`, `manifest.json`, `css/`, `js/`) into the repository root.
3. Go to **Settings → Pages**.
4. Under **Build and deployment**, set **Source** to `Deploy from a branch`, select `main` and `/ (root)`, then click **Save**.
5. Your live site will be ready at `https://<your-username>.github.io/<repo-name>/` within a minute.

## Architecture (Built for Future Complex UIs & Animations)

- `css/base.css` — Structural layout, responsive grids, modals, and semantic CSS custom properties.
- `css/themes.css` — UI Version slots (`body[data-ui-version="v1".."v4"]`) so new visual themes can be dropped in without touching app logic.
- `css/transitions.css` — Page & tab transition presets (`fade-slide`, `zoom-morph`, `curtain`, `none`) plus dedicated `#ambient-canvas-layer` and `#transition-overlay-layer` mounts for future animated pages (CSS/GSAP/Canvas/WebGL).
- `js/config.js` — Default tabs, OTT platform icon definitions, language code labels, and API defaults.
- `js/store.js` — `localStorage` state manager (`cineglow_watchlist_v1`) with automatic migration, tab/sub-tab CRUD, and JSON import/export.
- `js/search.js` — Parallel multi-engine search (`iTunes`, `TVMaze`, `Google Books`, `Open Library`, `Jikan`, `Wikipedia`, plus optional `TMDB`, `OMDb`, `Google CSE`) and YouTube video/playlist link parser.
- `js/poster.js` — Poster candidate picker, Google Images HD link builder, auto-HD URL upgrader, interactive drag/zoom/pan cropper, and SVG `#hd-sharpen` filter.
- `js/transitions.js` — View router & `TransitionManager` (View Transitions API with CSS fallback).
- `js/app.js` — Main UI controller, keyboard quick-jump engine, expandable item details, and Settings panel.
