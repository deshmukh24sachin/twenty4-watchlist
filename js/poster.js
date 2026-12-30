// ==========================================================================
// twenty4 — Poster HD Upgrader, Google Images HD Link & Interactive Cropper
// ==========================================================================

export function upgradePosterUrlToHD(url) {
  if (!url) return '';
  let u = String(url).trim();
  if (u.startsWith('data:')) return u;

  // TMDB: upgrade to w780/original
  u = u.replace(/https?:\/\/image\.tmdb\.org\/t\/p\/w\d+\//i, 'https://image.tmdb.org/t/p/original/');
  // iTunes artwork: upgrade to 1200x1200
  u = u.replace(/\/\d+x\d+bb\.(jpg|jpeg|png|webp)/i, '/1200x1200bb.$1');
  // Google Books: higher zoom, remove curl
  if (u.includes('books.google.com')) {
    u = u.replace(/^http:/, 'https:').replace('&edge=curl', '').replace(/zoom=\d/, 'zoom=3');
  }
  // Open Library: ensure -L.jpg
  if (u.includes('covers.openlibrary.org')) {
    u = u.replace(/-(S|M)\.jpg/i, '-L.jpg');
  }
  return u;
}

export function buildGoogleImagesHdUrl(title, suffix = '') {
  const q = suffix ? `${title} ${suffix}`.trim() : String(title || '').trim();
  return `https://www.google.com/search?tbm=isch&tbs=isz:l&q=${encodeURIComponent(q)}`;
}

export function posterTransformStyle(crop = { zoom: 100, x: 50, y: 50, rotate: 0, flipH: false, flipV: false }) {
  const c = crop || {};
  const zoom = Number(c.zoom || 100) / 100;
  const x = Number(c.x ?? 50);
  const y = Number(c.y ?? 50);
  const rotate = ((Number(c.rotate || 0) % 360) + 360) % 360;
  const sx = (c.flipH ? -1 : 1) * zoom;
  const sy = (c.flipV ? -1 : 1) * zoom;
  const parts = [`scale(${sx.toFixed(3)}, ${sy.toFixed(3)})`];
  if (rotate !== 0) parts.push(`rotate(${rotate}deg)`);
  return `object-position:${x}% ${y}%; transform:${parts.join(' ')};`;
}

/**
 * Attach pointer-drag repositioning to a poster crop stage element.
 */
export function bindCropDrag(stageEl, getCrop, onChange) {
  if (!stageEl) return () => {};
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let originX = 50;
  let originY = 50;

  const onDown = (e) => {
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    const c = getCrop();
    originX = c.x;
    originY = c.y;
    stageEl.setPointerCapture?.(e.pointerId);
  };

  const onMove = (e) => {
    if (!dragging) return;
    const rect = stageEl.getBoundingClientRect();
    const dx = ((e.clientX - startX) / rect.width) * 100;
    const dy = ((e.clientY - startY) / rect.height) * 100;
    const nextX = Math.max(0, Math.min(100, Math.round(originX - dx)));
    const nextY = Math.max(0, Math.min(100, Math.round(originY - dy)));
    onChange({ x: nextX, y: nextY });
  };

  const onUp = () => {
    dragging = false;
  };

  stageEl.addEventListener('pointerdown', onDown);
  stageEl.addEventListener('pointermove', onMove);
  stageEl.addEventListener('pointerup', onUp);
  stageEl.addEventListener('pointercancel', onUp);

  return () => {
    stageEl.removeEventListener('pointerdown', onDown);
    stageEl.removeEventListener('pointermove', onMove);
    stageEl.removeEventListener('pointerup', onUp);
    stageEl.removeEventListener('pointercancel', onUp);
  };
}
