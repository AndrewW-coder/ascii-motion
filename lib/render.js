// Renderers: the same surface as plain text, ANSI (terminals), HTML (coloured <pre>) or SVG
// (a still, or an animation of recorded frames). They all start from a frame: a snapshot of a
// surface as rows of runs of same-coloured text, so frames can be recorded once and exported
// to any format later.

/** Snapshot a surface: { cols, rows, lines: [[{ text, color }]] }, colour '' = default. */
export function frameOf(surface, ramp = surface.ramp) {
  const { cols, rows, ink, glyph, color } = surface;
  const last = ramp.length - 1, coloured = surface.colored;
  const lines = [];
  for (let y = 0, i = 0; y < rows; y++) {
    const runs = [];
    let text = '', cur = null;
    for (let x = 0; x < cols; x++, i++) {
      const g = glyph[i], v = ink[i];
      const ch = g || (v <= 0 ? ' ' : ramp[v >= 1 ? last : Math.round(v * last)]);
      const c = coloured && ch !== ' ' ? color[i] : cur ?? ''; // spaces join any run
      if (cur !== null && c !== cur) { runs.push({ text, color: cur }); text = ''; }
      cur = c;
      text += ch;
    }
    runs.push({ text, color: cur ?? '' });
    lines.push(runs);
  }
  return { cols, rows, lines };
}

const asFrame = (f, ramp) => (f.lines ? f : frameOf(f, ramp));

export const toText = (f, ramp) => asFrame(f, ramp).lines.map((r) => r.map((x) => x.text).join('')).join('\n');

// ---- colours ----------------------------------------------------------------------------------

const NAMED = { white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0], lime: [0, 255, 0], green: [0, 128, 0], blue: [0, 0, 255], yellow: [255, 255, 0], cyan: [0, 255, 255], magenta: [255, 0, 255], orange: [255, 165, 0], gray: [128, 128, 128], grey: [128, 128, 128] };
const colorCache = new Map();

/** Parse '#rgb', '#rrggbb', 'rgb(r g b)', 'hsl(h s% l%)' (commas optional) and a few names to [r, g, b]. */
export function parseColor(c) {
  if (!c) return null;
  if (colorCache.has(c)) return colorCache.get(c);
  let out = null;
  const s = c.trim().toLowerCase();
  if (s[0] === '#') {
    const h = s.length === 4 ? [...s.slice(1)].map((d) => d + d).join('') : s.slice(1, 7);
    out = [0, 2, 4].map((k) => parseInt(h.slice(k, k + 2), 16));
  } else {
    const m = /^(rgb|hsl)a?\(([^)]*)\)$/.exec(s);
    if (m) {
      const n = m[2].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
      if (m[1] === 'rgb') out = n.slice(0, 3).map(Math.round);
      else {
        const [h, sat, l] = [n[0], n[1] / 100, n[2] / 100];
        const k = (q) => (q + h / 30) % 12, a = sat * Math.min(l, 1 - l);
        const f = (q) => l - a * Math.max(-1, Math.min(k(q) - 3, 9 - k(q), 1));
        out = [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
      }
    } else out = NAMED[s] ?? null;
  }
  if (out && out.some((v) => Number.isNaN(v))) out = null;
  colorCache.set(c, out);
  return out;
}

const hex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** Nearest xterm-256 colour index (the 6x6x6 cube or the grey ramp). */
function ansi256([r, g, b]) {
  const q = (v) => (v < 48 ? 0 : v < 115 ? 1 : Math.floor((v - 35) / 40));
  const lv = [0, 95, 135, 175, 215, 255];
  const [cr, cg, cb] = [q(r), q(g), q(b)];
  const cube = 16 + 36 * cr + 6 * cg + cb, cd = (lv[cr] - r) ** 2 + (lv[cg] - g) ** 2 + (lv[cb] - b) ** 2;
  const avg = (r + g + b) / 3, gi = Math.max(0, Math.min(23, Math.round((avg - 8) / 10))), gv = 8 + gi * 10;
  const gd = (gv - r) ** 2 + (gv - g) ** 2 + (gv - b) ** 2;
  return gd < cd ? 232 + gi : cube;
}

// ---- ANSI -------------------------------------------------------------------------------------

/**
 * Text with ANSI colour codes for a terminal. color: 'truecolor' (default), '256', or false.
 * Lines end with a reset, so the output can be printed in place frame after frame.
 */
export function toANSI(f, { ramp, color = 'truecolor' } = {}) {
  const frame = asFrame(f, ramp);
  if (!color) return toText(frame);
  return frame.lines.map((runs) => {
    let out = '';
    for (const { text, color: c } of runs) {
      const rgb = parseColor(c);
      if (!rgb) out += `\x1b[39m${text}`;
      else out += (color === '256' ? `\x1b[38;5;${ansi256(rgb)}m` : `\x1b[38;2;${rgb.join(';')}m`) + text;
    }
    return out + '\x1b[0m';
  }).join('\n');
}

// ---- HTML -------------------------------------------------------------------------------------

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** HTML for the inside of a <pre>: coloured runs become <span style="color:…">. */
export function toHTML(f, ramp) {
  return asFrame(f, ramp).lines.map((runs) => runs.map(({ text, color }) => (color
    ? `<span style="color:${esc(color)}">${esc(text)}</span>` : esc(text))).join('')).join('\n');
}

// ---- SVG --------------------------------------------------------------------------------------

const SVG_DEFAULTS = { cw: 8.4, ch: 17, font: "ui-monospace, 'Cascadia Mono', Menlo, Consolas, monospace", size: 14, fg: '#d8d4c8', bg: '#0d0e0f', pad: 12 };

function svgRows(frame, o) {
  let out = '';
  frame.lines.forEach((runs, y) => {
    if (runs.every((r) => !r.text.trim())) return;
    let spans = '', x = 0;
    for (const { text, color } of runs) {
      const t = text.trimEnd(), lead = t.length - t.trimStart().length;
      if (t.trim()) spans += `<tspan x="${(o.pad + (x + lead) * o.cw).toFixed(1)}"${color ? ` fill="${esc(color)}"` : ''}>${esc(t.trimStart())}</tspan>`;
      x += text.length;
    }
    out += `<text y="${(o.pad + (y + 0.78) * o.ch).toFixed(1)}">${spans}</text>`;
  });
  return out;
}

function svgOpen(frame, o) {
  const w = Math.ceil(o.pad * 2 + frame.cols * o.cw), h = Math.ceil(o.pad * 2 + frame.rows * o.ch);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`
    + `<rect width="100%" height="100%" fill="${o.bg}"/>`
    + `<g font-family="${esc(o.font).replace(/"/g, '&quot;')}" font-size="${o.size}" fill="${o.fg}" xml:space="preserve">`;
}

/** One frame as an SVG image. Options: cw, ch (cell size px), font, size, fg, bg, pad. */
export function toSVG(f, opts = {}) {
  const o = { ...SVG_DEFAULTS, ...opts }, frame = asFrame(f, o.ramp);
  return `${svgOpen(frame, o)}${svgRows(frame, o)}</g></svg>`;
}

/**
 * Recorded frames as one looping animated SVG (CSS keyframes, no script), so it plays in a
 * browser, an <img> tag or a README. Consecutive identical frames are merged.
 */
export function toAnimatedSVG(frames, { fps = 15, ...opts } = {}) {
  const o = { ...SVG_DEFAULTS, ...opts };
  if (!frames.length) throw new Error('no frames');
  const shots = [];
  for (const f of frames) {
    const body = svgRows(f, o), prev = shots[shots.length - 1];
    if (prev && prev.body === body) prev.n++; else shots.push({ body, n: 1 });
  }
  const total = frames.length / fps, N = frames.length;
  let css = '', start = 0, groups = '';
  shots.forEach((s, k) => {
    const a = (100 * start) / N, b = (100 * (start + s.n)) / N;
    css += `@keyframes f${k}{0%,${a.toFixed(3)}%{visibility:hidden}${a.toFixed(3)}%,${b.toFixed(3)}%{visibility:visible}${b.toFixed(3)}%,100%{visibility:hidden}}`
      + `.f${k}{animation:f${k} ${total.toFixed(3)}s step-end infinite}`;
    groups += `<g class="f${k}" visibility="hidden">${s.body}</g>`;
    start += s.n;
  });
  return `${svgOpen(frames[0], o)}<style>${css}</style>${groups}</g></svg>`;
}

// ---- recording --------------------------------------------------------------------------------

/**
 * Record frames from anything with { timeline, draw(surface, timeline), ramp? } (a demo instance
 * or a loaded scene) by seeking: deterministic, and as fast as it can draw.
 * duration defaults to one cycle (one loop, or there-and-back when alternating).
 */
export function record(inst, surface, { fps = 15, duration, start = 0 } = {}) {
  const tl = inst.timeline;
  const len = duration ?? (Number.isFinite(tl.duration) ? tl.duration : tl.cycle);
  const n = Math.max(1, Math.round((len / 1000) * fps)), frames = [];
  for (let k = 0; k < n; k++) {
    tl.seek(start + (k * 1000) / fps);
    surface.clear();
    inst.draw(surface, tl);
    frames.push(frameOf(surface, inst.ramp ?? surface.ramp));
  }
  return frames;
}

export { hex };
