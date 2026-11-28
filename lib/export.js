// Browser-only exports: recorded frames (render.js frameOf / record) drawn onto a canvas, then
// encoded as an animated GIF (gif.js) or a WebM video (MediaRecorder). SVG and text exports
// don't need a canvas: see toAnimatedSVG and toText in render.js.
import { parseColor } from './render.js';
import { encodeGIF } from './gif.js';

const DEFAULTS = { size: 14, lineHeight: 1.1, font: "ui-monospace, 'Cascadia Mono', Menlo, Consolas, monospace", fg: '#d8d4c8', bg: '#0d0e0f', pad: 12 };

/** A canvas sized for the frames, and a draw(frame) that paints one. */
export function frameCanvas(first, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const font = `${o.size}px ${o.font}`;
  ctx.font = font;
  const cw = ctx.measureText('M'.repeat(50)).width / 50, ch = Math.round(o.size * o.lineHeight);
  canvas.width = Math.ceil(o.pad * 2 + first.cols * cw);
  canvas.height = Math.ceil(o.pad * 2 + first.rows * ch);
  const draw = (frame) => {
    ctx.fillStyle = o.bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.font = font;
    ctx.textBaseline = 'middle';
    frame.lines.forEach((runs, y) => {
      let x = 0;
      for (const { text, color } of runs) {
        ctx.fillStyle = color || o.fg;
        // Per character, so the grid stays exact even if the font's advance isn't cw.
        for (let k = 0; k < text.length; k++) if (text[k] !== ' ') ctx.fillText(text[k], o.pad + (x + k) * cw, o.pad + (y + 0.5) * ch);
        x += text.length;
      }
    });
  };
  return { canvas, ctx, draw, options: o };
}

/**
 * A palette for anti-aliased text: the background, plus each colour used blended over the
 * background at 8 levels, and a lookup from any pixel to its nearest palette entry.
 */
function textPalette(frames, o) {
  const bg = parseColor(o.bg), cols = new Set([o.fg]);
  for (const f of frames) for (const runs of f.lines) for (const r of runs) if (r.color) cols.add(r.color);
  const base = [...cols].map(parseColor).filter(Boolean).slice(0, 31);
  const palette = [bg];
  for (const c of base) for (let k = 1; k <= 8; k++) palette.push(c.map((v, j) => Math.round(bg[j] + ((v - bg[j]) * k) / 8)));
  const lut = new Int16Array(1 << 15).fill(-1);
  const nearest = (r, g, b) => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let idx = lut[key];
    if (idx >= 0) return idx;
    let best = Infinity;
    for (let p = 0; p < palette.length; p++) {
      const c = palette[p], d = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2;
      if (d < best) { best = d; idx = p; }
    }
    lut[key] = idx;
    return idx;
  };
  return { palette, nearest };
}

/** Frames -> animated GIF Blob. onProgress(0..1) is called while encoding. */
export async function exportGIF(frames, { fps = 15, onProgress, ...opts } = {}) {
  const { canvas, ctx, draw, options } = frameCanvas(frames[0], opts);
  const { palette, nearest } = textPalette(frames, options);
  const { width, height } = canvas, out = [];
  for (let f = 0; f < frames.length; f++) {
    draw(frames[f]);
    const px = ctx.getImageData(0, 0, width, height).data, idx = new Uint8Array(width * height);
    for (let i = 0, j = 0; i < idx.length; i++, j += 4) idx[i] = nearest(px[j], px[j + 1], px[j + 2]);
    out.push(idx);
    if (f % 5 === 0) { onProgress?.(f / frames.length); await new Promise((r) => setTimeout(r)); }
  }
  // GIF delays are whole centiseconds: spread the rounding so the total length stays right.
  const delays = [];
  let acc = 0;
  for (let f = 0; f < frames.length; f++) { const t = Math.round(((f + 1) * 100) / fps); delays.push(t - acc); acc = t; }
  return new Blob([encodeGIF({ width, height, palette, frames: out, delays })], { type: 'image/gif' });
}

/** Frames -> WebM video Blob, recorded in real time (one frame every 1000 / fps ms). */
export async function exportWebM(frames, { fps = 30, onProgress, ...opts } = {}) {
  if (typeof MediaRecorder === 'undefined') throw new Error('this browser has no MediaRecorder');
  const { canvas, draw } = frameCanvas(frames[0], opts);
  const stream = canvas.captureStream(0), track = stream.getVideoTracks()[0];
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 4e6 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((r) => { rec.onstop = r; });
  draw(frames[0]);
  rec.start();
  const t0 = performance.now();
  for (let f = 0; f < frames.length; f++) {
    draw(frames[f]);
    track.requestFrame?.();
    onProgress?.(f / frames.length);
    const wait = t0 + ((f + 1) * 1000) / fps - performance.now();
    await new Promise((r) => setTimeout(r, Math.max(0, wait)));
  }
  rec.stop();
  await done;
  return new Blob(chunks, { type: 'video/webm' });
}

/** Save a Blob or string as a download. */
export function download(data, name, type = 'text/plain') {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
