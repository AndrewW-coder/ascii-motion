// A 5x7 bitmap font, so big letters can be rasterized where there is no canvas (Node, the
// terminal player, exports). Each glyph is 7 rows of 5 bits, most significant bit on the left.
// Lowercase letters use the uppercase shapes.

const G = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14],
  D: [28, 18, 17, 17, 17, 18, 28], E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14],
  J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16], Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
  0: [14, 17, 19, 21, 25, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 2, 4, 8, 31],
  3: [31, 2, 4, 2, 1, 17, 14], 4: [2, 6, 10, 18, 31, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14],
  6: [6, 8, 16, 30, 17, 17, 14], 7: [31, 1, 2, 4, 8, 8, 8], 8: [14, 17, 17, 14, 17, 17, 14],
  9: [14, 17, 17, 15, 1, 2, 12],
  '!': [4, 4, 4, 4, 4, 0, 4], '?': [14, 17, 1, 2, 4, 0, 4], '.': [0, 0, 0, 0, 0, 12, 12],
  ',': [0, 0, 0, 0, 12, 4, 8], ':': [0, 12, 12, 0, 12, 12, 0], '-': [0, 0, 0, 31, 0, 0, 0],
  '+': [0, 4, 4, 31, 4, 4, 0], '/': [1, 1, 2, 4, 8, 16, 16], "'": [4, 4, 8, 0, 0, 0, 0],
  '&': [12, 18, 20, 8, 21, 18, 13], '#': [10, 10, 31, 10, 31, 10, 10], '*': [0, 4, 21, 14, 21, 4, 0],
};
const MISSING = [31, 17, 17, 17, 17, 17, 31];

/** Is the font's pixel (px, py) set for character ch? (px 0..4, py 0..6) */
const pixel = (rows, px, py) => px >= 0 && px < 5 && py >= 0 && py < 7 && ((rows[py] >> (4 - px)) & 1) === 1;

/**
 * Rasterize one character to a coverage mask `rows` cells tall, the same shape rasterText()
 * returns: { w, h, mask }. Each cell is supersampled 4x4 into the 5x7 grid, so edges get partial
 * ink when the scale isn't a whole number. Empty columns are cropped like a font's bearings.
 */
export function bitmapText(str, rows, aspect = 2) {
  const glyphs = [...str].map((c) => (c === ' ' ? null : G[c.toUpperCase()] ?? MISSING));
  const H = Math.max(1, Math.round(rows));
  const scale = (H * aspect) / 7;            // font pixels -> cell widths
  const gw = Math.max(1, Math.round(5 * scale)); // one glyph's width in cells
  const gap = Math.max(1, Math.round(scale));
  const w = Math.max(1, glyphs.length * (gw + gap) - gap);
  const mask = new Float32Array(w * H), S = 4;
  for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) {
    const g = Math.floor(x / (gw + gap)), gx = x - g * (gw + gap), rowsBits = glyphs[g];
    if (!rowsBits || gx >= gw) continue;
    let hit = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      if (pixel(rowsBits, Math.floor(((gx + (sx + 0.5) / S) / gw) * 5), Math.floor(((y + (sy + 0.5) / S) / H) * 7))) hit++;
    }
    mask[y * w + x] = hit / (S * S);
  }
  // Crop empty columns on both sides.
  const used = (x) => { for (let y = 0; y < H; y++) if (mask[y * w + x] > 0.05) return true; return false; };
  let x0 = 0, x1 = w - 1;
  while (x0 < x1 && !used(x0)) x0++;
  while (x1 > x0 && !used(x1)) x1--;
  const cw = x1 - x0 + 1, out = new Float32Array(cw * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < cw; x++) out[y * cw + x] = mask[y * w + x0 + x];
  return { w: cw, h: H, mask: out };
}
