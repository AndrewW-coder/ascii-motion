// Rasterize text into per-cell coverage masks, so any string can be drawn as big ASCII letters.
// In a browser this uses a canvas and a real font; elsewhere (Node, the terminal player) it falls
// back to a built-in 5x7 bitmap font.
import { bitmapText } from './bitmap-font.js';

/**
 * @returns {{ w, h, mask: Float32Array }} coverage 0..1 per cell, w columns by h rows
 * @param {string} str
 * @param {number} rows   letter height in rows
 * @param {number} aspect cell height / cell width
 */
export function rasterText(str, rows, aspect = 2, font = '{px}px Impact, "Haettenschweiler", "Arial Narrow Bold", sans-serif') {
  if (typeof document === 'undefined' || font === 'bitmap') return bitmapText(str, rows, aspect);
  const k = 6; // supersampling: pixels per cell width
  const cellH = k * aspect;
  const px = Math.round(rows * cellH * 1.18);
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d', { willReadFrequently: true });
  const f = font.replace('{px}', px);
  ctx.font = f;
  const width = Math.ceil(ctx.measureText(str).width);
  const w = Math.max(1, Math.ceil(width / k)), h = rows;
  c.width = w * k;
  c.height = Math.ceil(h * cellH);
  ctx.font = f;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#fff';
  ctx.fillText(str, 0, c.height * 0.9);
  const data = ctx.getImageData(0, 0, c.width, c.height).data;
  const mask = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * cellH), y1 = Math.floor((y + 1) * cellH);
    for (let x = 0; x < w; x++) {
      let sum = 0, n = 0;
      for (let py = y0; py < y1; py++) for (let qx = x * k; qx < (x + 1) * k; qx++, n++) sum += data[(py * c.width + qx) * 4 + 3];
      mask[y * w + x] = sum / (n * 255);
    }
  }
  // Crop empty columns (the font's side bearings) so letters can sit tight together.
  const used = (x) => { for (let y = 0; y < h; y++) if (mask[y * w + x] > 0.05) return true; return false; };
  let x0 = 0, x1 = w - 1;
  while (x0 < x1 && !used(x0)) x0++;
  while (x1 > x0 && !used(x1)) x1--;
  const cw = x1 - x0 + 1;
  const out = new Float32Array(cw * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < cw; x++) out[y * cw + x] = mask[y * w + x0 + x];
  return { w: cw, h, mask: out };
}

/**
 * splitText for big letters: rasterize each letter of a word separately and lay them out
 * centred, shrinking the height until the word fits maxWidth. Each letter is an animatable
 * object (home x0, y0; animate x, y, opacity) with its coverage mask, ready for drawLetter().
 */
export function rasterWord(word, { rows, maxWidth, aspect = 2, gap = 2, center = [0, 0], minRows = 4, font } = {}) {
  let H = Math.max(minRows, Math.round(rows)), masks, total;
  for (;;) {
    masks = [...word].map((ch) => (ch === ' ' ? { w: Math.ceil(H * 0.5), h: H, mask: new Float32Array(0), space: true } : rasterText(ch, H, aspect, font)));
    total = masks.reduce((a, m) => a + m.w, 0) + gap * (masks.length - 1);
    if (total <= maxWidth || H <= minRows) break;
    H = Math.max(minRows, Math.min(H - 1, Math.floor((H * maxWidth) / total)));
  }
  let x = Math.round(center[0] - total / 2);
  const y0 = Math.round(center[1] - H / 2);
  const letters = [];
  masks.forEach((m, i) => {
    if (!m.space) letters.push({ ...m, char: word[i], index: letters.length, x0: x, y0, x: 0, y: 0, opacity: 1 });
    x += m.w + gap;
  });
  return { letters, width: total, height: H };
}

/** Draw a rasterized letter's coverage as ink at its current position (sub-cell, via splat). */
export function drawLetter(s, l, { ink = 1, at } = {}) {
  for (let my = 0; my < l.h; my++) {
    for (let mx = 0; mx < l.w; mx++) {
      const cov = l.mask[my * l.w + mx];
      if (cov < 0.05) continue;
      const px = l.x0 + l.x + mx, py = l.y0 + l.y + my;
      if (at) { const r = at(px, py, mx, my, cov * l.opacity * ink); if (r) s.splat(r[0], r[1], r[2]); }
      else s.splat(px, py, cov * l.opacity * ink);
    }
  }
}
