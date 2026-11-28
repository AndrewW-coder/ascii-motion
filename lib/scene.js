// Scenes as data. A scene is a JSON-friendly object: a list of nodes (text, shapes, paths,
// particles, ...) drawn as layers, and a timeline written as a list of entries. loadScene()
// turns it into live objects plus a Timeline, so a whole piece can be saved, shared, edited by
// a tool, or generated, without writing code.
//
//   {
//     "name": "intro", "ramp": " .:-=+*#%@", "loop": true,
//     "nodes": [
//       { "id": "ring", "type": "path", "path": { "type": "circle", "x": "50%", "y": "50%", "r": "30%" } },
//       { "id": "title", "type": "text", "text": "hello", "x": "50%", "y": "50%", "align": "center",
//         "blend": "difference", "mask": "wipe" }
//     ],
//     "timeline": [
//       { "target": "ring", "end": [0, 1], "duration": 1200, "ease": "inOutQuad" },
//       { "label": "title", "at": "+=200" },
//       { "target": "title.chars", "y": [-3, 0], "delay": { "stagger": 30 }, "at": "title" }
//     ]
//   }
//
// Units: a number is cells. A string like "50%" is a share of the stage: columns for x, w, rx;
// rows for y, h; the shorter side (in cell widths) for r, size, ry. A suffix picks the side
// explicitly: "60%w", "60%h", "60%s". "+=10" stays relative.
//
// Layers: every node draws into its own layer, then layers are composited in order onto the
// stage with the node's opacity, blend mode and mask (another node's layer, usually hidden).
import { createTimeline } from './timeline.js';
import { stagger } from './stagger.js';
import { spring, cubicBezier } from './ease.js';
import { Surface } from './surface.js';
import { splitText, scrambleText } from './text.js';
import { paths, createPath, createDrawable, createMotionPath } from './path.js';
import { createShape, shade } from './shapes.js';
import { rasterWord } from './raster.js';
import { hash } from './util.js';
import { createSimulation, SIM_MODELS } from './sim.js';

export const BLEND_MODES = ['normal', 'add', 'subtract', 'erase', 'replace', 'difference'];

// ---- units --------------------------------------------------------------------------------

export function unitResolver({ cols, rows, aspect }) {
  const short = Math.min(cols, rows * aspect); // in cell widths
  const basis = {
    x: cols, w: cols, rx: cols, maxWidth: cols, dx: cols,
    y: rows, h: rows, rows, dy: rows,
    ry: short, r: short, size: short, length: short,
  };
  const explicit = { w: cols, h: rows, s: short };
  /**
   * Resolve a value for a property key: '50%' -> cells (of the key's own axis), '50%w' / '50%h' /
   * '50%s' -> of the width / height / short side, '+=10%' -> '+=n', everything else as is.
   */
  const unit = (key, v) => {
    if (typeof v !== 'string') return v;
    const m = /^([+\-*]=)?\s*(-?[\d.]+)%([whs])?$/.exec(v.trim());
    if (!m) return v;
    const n = (parseFloat(m[2]) / 100) * (m[3] ? explicit[m[3]] : basis[key] ?? short);
    return m[1] ? `${m[1]}${n}` : n;
  };
  return unit;
}

// ---- node types -----------------------------------------------------------------------------
// Each type: defaults (animatable numbers, set from the spec), init(node, spec, ctx) to build
// helpers and parts (named target groups), and draw(node, layer, ctx).

function buildPath(spec, ctx, unit) {
  if (!spec || typeof spec !== 'object') throw new Error('path node needs a "path" object');
  const r = (k, d) => unit(k, spec[k] ?? d);
  const { aspect, cols, rows } = ctx;
  switch (spec.type ?? 'circle') {
    case 'circle': return paths.circle(r('x', cols / 2), r('y', rows / 2), r('r', '30%'), aspect, spec.start ?? -90);
    case 'lissajous': return paths.lissajous(r('x', cols / 2), r('y', rows / 2), r('rx', '30%'), r('ry', '30%'), spec.a ?? 3, spec.b ?? 2, spec.phase ?? Math.PI / 4, aspect);
    case 'polygon': return paths.polygon(spec.points.map(([x, y]) => [unit('x', x), unit('y', y)]), aspect);
    case 'points': return createPath(spec.points.map(([x, y]) => [unit('x', x), unit('y', y)]), { aspect, closed: spec.closed });
    default: throw new Error(`unknown path type "${spec.type}" (circle, lissajous, polygon, points)`);
  }
}

const TYPES = {
  text: {
    defaults: { x: 0, y: 0, opacity: 1, reveal: 1 },
    init(node, spec) {
      const split = splitText(spec.text ?? '', { align: spec.align ?? 'left', lineHeight: spec.lineHeight ?? 1 });
      node.split = split;
      node.wordOffsets = split.words.map(() => ({ x: 0, y: 0 }));
      node.lineOffsets = split.lines.map(() => ({ x: 0, y: 0 }));
      if (spec.scramble) {
        node.scrambler = scrambleText(spec.text, spec.scramble === true ? {} : spec.scramble);
        if (spec.reveal === undefined) node.reveal = 0;
      }
      node.parts = { chars: split.chars, words: node.wordOffsets, lines: node.lineOffsets };
    },
    draw(node, s, { time }) {
      const { split, wordOffsets: W, lineOffsets: L, scrambler } = node;
      let shown = null;
      if (scrambler) { scrambler.reveal = node.reveal; shown = scrambler.value(time); }
      for (const c of split.chars) {
        if (c.opacity < 0.5) continue;
        const ch = shown ? shown[c.src] : c.char;
        if (!ch || ch === ' ') continue;
        const w = W[c.word], l = L[c.line];
        s.put(node.x + c.x0 + c.x + w.x + l.x, node.y + c.y0 + c.y + w.y + l.y, ch);
      }
    },
  },

  // Big rasterized letters (browser only: needs a canvas to rasterize the font).
  bigtext: {
    defaults: { x: 0, y: 0, opacity: 1, ink: 1 },
    init(node, spec, ctx, unit) {
      const rows = unit('rows', spec.rows ?? '40%');
      const word = rasterWord(spec.text ?? '', {
        rows, maxWidth: unit('maxWidth', spec.maxWidth ?? '90%'), aspect: ctx.aspect,
        gap: spec.gap ?? 2, minRows: spec.minRows ?? 4, font: spec.font,
      });
      node.word = word;
      node.parts = { letters: word.letters };
    },
    draw(node, s) {
      for (const l of node.word.letters) {
        const a = l.opacity * node.ink;
        if (a <= 0) continue;
        for (let my = 0; my < l.h; my++) for (let mx = 0; mx < l.w; mx++) {
          const cov = l.mask[my * l.w + mx];
          if (cov >= 0.05) s.splat(node.x + l.x0 + l.x + mx, node.y + l.y0 + l.y + my, cov * a);
        }
      }
    },
  },

  // A morphing signed-distance shape (createShape).
  shape: {
    defaults: { x: 0, y: 0, size: 8, rotate: 0, scale: 1, morph: 0, opacity: 1 },
    init(node, spec) {
      node.shape = createShape({ shapes: spec.shapes ?? (spec.shape ? [spec.shape] : ['circle']) });
    },
    draw(node, s) {
      const sh = node.shape;
      for (const k of ['x', 'y', 'size', 'rotate', 'scale', 'morph']) sh[k] = node[k];
      const R = node.size * node.scale, reach = R * 1.6 + 2, a = s.aspect;
      if (R <= 0) return;
      s.field((u, v) => {
        if (Math.abs(u - node.x) > reach || Math.abs(v - node.y * a) > reach) return 0;
        return shade(sh.distance(u, v, a), R);
      });
    },
  },

  // A stroke drawn on and off by animating start / end (createDrawable).
  path: {
    defaults: { start: 0, end: 0, opacity: 1 },
    init(node, spec, ctx, unit) {
      node.path = buildPath(spec.path, ctx, unit);
      node.drawable = createDrawable(node.path, { pen: spec.pen ?? '*', tail: spec.tail ?? '.', char: spec.char });
    },
    draw(node, s) {
      node.drawable.start = node.start;
      node.drawable.end = node.end;
      node.drawable.draw(s);
    },
  },

  // Something riding a path: "path" is a path node's id or an inline path spec.
  follower: {
    defaults: { progress: 0, opacity: 1 },
    init(node, spec, ctx, unit, byId) {
      const src = typeof spec.path === 'string' ? byId(spec.path) : null;
      if (src && !src.path) throw new Error(`follower "${node.id}": node "${spec.path}" is not a path`);
      node.motion = createMotionPath(src ? src.path : buildPath(spec.path, ctx, unit));
      node.glyph = spec.glyph ?? '@';
      node.trailSpec = spec.trail === false ? null : { length: 0.08, steps: 30, ink: 0.9, falloff: 0.9, ...(spec.trail || {}) };
    },
    draw(node, s) {
      const m = node.motion;
      m.progress = node.progress;
      if (node.trailSpec) m.trail(s, node.trailSpec);
      if (node.glyph) s.put(m.x, m.y, node.glyph);
    },
  },

  // A burst of particles, a pure function of `progress` (0 = at the source, 1 = gone), so it
  // scrubs like everything else. Speeds are in cells over the burst; gravity pulls down in rows.
  particles: {
    defaults: { x: 0, y: 0, progress: 0, opacity: 1, speed: 20, spread: 360, angle: -90, gravity: 0 },
    init(node, spec) {
      node.count = spec.count ?? 60;
      node.seed = spec.seed ?? 1;
    },
    draw(node, s) {
      const p = node.progress;
      if (p <= 0 || p >= 1) return;
      const fade = 1 - p;
      for (let i = 0; i < node.count; i++) {
        const h1 = hash(i, node.seed, 1), h2 = hash(i, node.seed, 2), h3 = hash(i, node.seed, 3);
        const a = ((node.angle + (h1 - 0.5) * node.spread) * Math.PI) / 180;
        const d = node.speed * (0.35 + 0.65 * h2) * (1 - (1 - p) * (1 - p)); // outQuad travel
        s.splat(node.x + Math.cos(a) * d, node.y + (Math.sin(a) * d) / s.aspect + node.gravity * p * p, fade * (0.5 + 0.5 * h3));
      }
    },
  },

  // A filled rectangle with sub-cell coverage at the edges: wipes, bars, masks.
  rect: {
    defaults: { x: 0, y: 0, w: 0, h: 0, ink: 1, opacity: 1 },
    draw(node, s) {
      const { x, y, w, h, ink } = node;
      if (w <= 0 || h <= 0 || ink <= 0) return;
      const x1 = x + w, y1 = y + h;
      for (let cy = Math.max(0, Math.floor(y)); cy < Math.min(s.rows, Math.ceil(y1)); cy++) {
        const fy = Math.min(cy + 1, y1) - Math.max(cy, y);
        for (let cx = Math.max(0, Math.floor(x)); cx < Math.min(s.cols, Math.ceil(x1)); cx++) {
          const fx = Math.min(cx + 1, x1) - Math.max(cx, x);
          s.max(cx, cy, ink * fx * fy);
        }
      }
    },
  },
};

// Simulations (lib/sim.js) as nodes. Their animatable numbers are parameters the timeline can
// tween; the simulation reads them at each step's own time, so it still scrubs. Config shared by
// all of them: start (ms, local timeline time the sim starts at), duration (ms the sim keeps the
// timeline running for), collide (ids of nodes that block it, drawn at collideAt, default start).
const SIM_CONFIG = { start: 0, duration: 8000, collide: [], collideAt: null, seed: 1 };
const SIMS = {
  sand: { defaults: { x: 0, y: 0, spread: 6, rate: 160, drain: 0, opacity: 1 }, config: {} },
  ripple: { defaults: { x: 0, y: 0, amplitude: 0, frequency: 1.2, rain: 2, strength: 1, damping: 0.4, gain: 1.5, opacity: 1 }, config: { drops: [] } },
  cloth: { defaults: { x: 0, y: 0, w: 30, h: 10, gravity: 30, wind: 0, gust: 0, opacity: 1 }, config: { grid: [12, 7], pin: 'top', style: 'lines' } },
  flock: { defaults: { x: 0, y: 0, attract: 0.5, speed: 18, opacity: 1 }, config: { count: 60 } },
};
export const SIM_TYPES = Object.keys(SIMS);
for (const [kind, def] of Object.entries(SIMS)) {
  TYPES[kind] = {
    defaults: def.defaults,
    init(node, spec, ctx, unit) {
      node.sim = null;
      node.simStart = Number(spec.start ?? 0) || 0;
      node.simDuration = Number(spec.duration ?? SIM_CONFIG.duration) || 0;
      node.collide = spec.collide == null ? [] : [].concat(spec.collide);
      node.collideAt = spec.collideAt == null || spec.collideAt === '' ? node.simStart : Number(spec.collideAt) || 0;
      node.simOpts = { seed: spec.seed ?? 1 };
      for (const [k, d] of Object.entries(def.config)) node.simOpts[k] = spec[k] ?? d;
      if (kind === 'ripple') node.simOpts.drops = node.simOpts.drops.map((d) => ({ ...d, x: unit('x', d.x ?? '50%'), y: unit('y', d.y ?? '50%') }));
    },
    draw(node, s, { local }) {
      if (!node.sim) return;
      const state = node.sim.stateAt(Math.max(0, local - node.simStart));
      node.model.draw(state, s, (k) => node[k]);
    },
  };
}

// A scene inside a scene. "scene" is an inline spec or the name of an include (a scene file,
// fetched beforehand: see collectIncludes). The clip plays it from `start` (local ms) at `speed`,
// for `duration` (default: the inner scene's length; required when it loops). Before and after
// it draws nothing, unless `hold` keeps its first / last frame. x, y shift it by whole cells.
TYPES.clip = {
  defaults: { x: 0, y: 0, opacity: 1 },
  init(node, spec, ctx) {
    const ref = spec.scene;
    let inner = ref, name = null;
    if (typeof ref === 'string') {
      name = ref;
      if ((ctx.stack ?? []).includes(name)) throw new Error(`"${name}" includes itself (${[...ctx.stack, name].join(' -> ')})`);
      inner = ctx.includes?.[name];
      if (!inner) throw new Error(`include "${name}" isn't loaded (load it with collectIncludes first)`);
    }
    if (!inner || typeof inner !== 'object') throw new Error('clip needs a "scene": an inline scene or an include name');
    node.inner = loadScene(inner, ctx, { includes: ctx.includes, stack: name ? [...(ctx.stack ?? []), name] : ctx.stack });
    node.clipStart = Number(spec.start ?? 0) || 0;
    node.clipSpeed = Number(spec.speed ?? 1) || 1;
    const len = spec.duration ?? node.inner.timeline.duration;
    if (!Number.isFinite(len)) throw new Error(`the scene loops, so the clip needs a "duration" (ms of the inner scene to play)`);
    node.clipLength = Number(len);
    node.clipHold = !!spec.hold;
  },
  draw(node, s, { local }) {
    let t = (local - node.clipStart) * node.clipSpeed;
    if (t < 0 || t > node.clipLength) {
      if (!node.clipHold) return;
      t = Math.max(0, Math.min(node.clipLength, t));
    }
    const inner = node.inner;
    inner.timeline.seek(t);
    const dx = Math.round(node.x), dy = Math.round(node.y);
    if (!dx && !dy) { inner.draw(s); return; }
    const tmp = (node.tmp ??= new Surface(s.cols, s.rows, s.aspect));
    tmp.clear();
    inner.draw(tmp);
    for (let y = 0; y < s.rows; y++) for (let x = 0; x < s.cols; x++) {
      const sx = x - dx, sy = y - dy;
      if (sx < 0 || sy < 0 || sx >= s.cols || sy >= s.rows) continue;
      const i = y * s.cols + x, j = sy * s.cols + sx;
      s.ink[i] = tmp.ink[j]; s.glyph[i] = tmp.glyph[j];
      if (tmp.color[j]) { s.color[i] = tmp.color[j]; s.colored = true; }
    }
  },
};

/**
 * Fetch every scene a spec includes by name (clips with "scene": "name.json"), recursively, with
 * `fetchJSON(name) -> Promise<spec>`. Returns { name: spec } for loadScene(spec, size, { includes }).
 */
export async function collectIncludes(spec, fetchJSON, out = {}) {
  const names = (spec.nodes ?? []).filter((n) => n.type === 'clip' && typeof n.scene === 'string').map((n) => n.scene);
  for (const name of names) {
    if (name in out) continue;
    out[name] = null; // claimed, so a cycle stops here (loadScene reports it)
    out[name] = await fetchJSON(name);
    await collectIncludes(out[name], fetchJSON, out);
  }
  for (const n of spec.nodes ?? []) if (n.type === 'clip' && n.scene && typeof n.scene === 'object') await collectIncludes(n.scene, fetchJSON, out);
  return out;
}

const BIND_MODES = ['set', 'add', 'mul'];
/**
 * A node's bindings: { prop: { input, range: [lo, hi], mode } }. At draw time the prop becomes
 * lo + input * (hi - lo) ('set', the default), or that added to / multiplied with the value the
 * timeline gives it ('add', 'mul'). Inputs are declared with defaults in the spec's "inputs".
 */
function bindingsOf(node, bind, inputs, unit) {
  return Object.entries(bind).map(([prop, b]) => {
    const where = `node "${node.id}": bind.${prop}`;
    if (typeof node[prop] !== 'number') throw new Error(`${where}: "${prop}" is not an animatable number of a ${node.type}`);
    if (SIMS[node.type] && prop !== 'opacity') throw new Error(`${where}: a simulation reads its parameters while stepping, so only its opacity can be bound`);
    if (!b || typeof b !== 'object') throw new Error(`${where}: should be { "input": name, "range": [lo, hi], "mode": "set" }`);
    if (!(b.input in inputs)) throw new Error(`${where}: unknown input "${b.input}" (inputs: ${Object.keys(inputs).join(', ') || 'none: declare them in "inputs"'})`);
    const mode = b.mode ?? 'set';
    if (!BIND_MODES.includes(mode)) throw new Error(`${where}: unknown mode "${mode}" (${BIND_MODES.join(', ')})`);
    const [lo, hi] = (b.range ?? [0, 1]).map((v) => Number(unit(prop, v)));
    return { prop, input: b.input, lo, hi, mode };
  });
}

/** Build a sim node's simulation; parameters are sampled from the timeline at each step's time. */
function buildSim(node, timeline, ctx, solid) {
  const model = SIM_MODELS[node.type]({ ...ctx, ...node.simOpts, solid });
  const at = (T) => { const c = {}; return (k) => (k in c ? c[k] : (c[k] = timeline.sample(node, k, T))); };
  node.model = model;
  node.sim = createSimulation({
    dt: model.dt,
    init: () => model.init(at(node.simStart)),
    step: (s, i, dt) => model.step(s, i, dt, at(node.simStart + i * dt)),
  });
}

export const NODE_TYPES = Object.keys(TYPES);

/**
 * What each node type takes, for tools that build or edit scenes: `animatable` numbers (the
 * timeline can tween them), `config` keys read once at load (with their defaults), and a
 * `template` for a new node. Every type also takes id, visible, blend, mask, maskInvert, color.
 */
export const NODE_SCHEMA = {
  text: { config: { text: '', align: 'left', lineHeight: 1, scramble: false },
    template: { text: 'hello', x: '50%', y: '50%', align: 'center' } },
  bigtext: { config: { text: '', rows: '40%', maxWidth: '90%', gap: 2, minRows: 4, font: '' },
    template: { text: 'BIG', x: '50%', y: '50%', rows: '30%' } },
  shape: { config: { shapes: ['circle'] },
    template: { shapes: ['circle', 'star'], x: '50%', y: '50%', size: '20%' } },
  path: { config: { path: { type: 'circle' }, pen: '*', tail: '.', char: '' },
    template: { path: { type: 'circle', x: '50%', y: '50%', r: '30%' }, end: 1 } },
  follower: { config: { path: '', glyph: '@', trail: {} },
    template: { path: { type: 'circle', x: '50%', y: '50%', r: '30%' }, progress: 0.25 } },
  particles: { config: { count: 60, seed: 1 },
    template: { x: '50%', y: '50%', progress: 0.3, speed: '30%' } },
  rect: { config: {},
    template: { x: '30%', y: '35%', w: '40%', h: '30%', ink: 0.4 } },
  sand: { config: { ...SIM_CONFIG, ...SIMS.sand.config },
    template: { x: '50%', y: '5%', spread: 4, duration: 6000 } },
  ripple: { config: { ...SIM_CONFIG, ...SIMS.ripple.config },
    template: { x: '50%', y: '50%', amplitude: 1, rain: 1, duration: 6000 } },
  cloth: { config: { ...SIM_CONFIG, ...SIMS.cloth.config },
    template: { x: '30%', y: '15%', w: '40%', h: '45%', wind: 20, gust: 15, duration: 6000 } },
  flock: { config: { ...SIM_CONFIG, ...SIMS.flock.config },
    template: { x: '50%', y: '50%', duration: 6000 } },
  clip: { config: { scene: {}, start: 0, speed: 1, duration: null, hold: false },
    template: { scene: { nodes: [{ id: 'star', type: 'shape', shapes: ['star'], x: '50%', y: '50%', size: '15%' }],
      timeline: [{ target: 'star', rotate: 360, duration: 2000, ease: 'inOutQuad' }] } } },
};
for (const [type, s] of Object.entries(NODE_SCHEMA)) s.animatable = Object.keys(TYPES[type].defaults);

// ---- timeline -------------------------------------------------------------------------------

const SETTING_KEYS = new Set(['duration', 'delay', 'ease', 'loop', 'alternate']);
const ENTRY_KEYS = new Set(['target', 'at', 'set', 'label', 'wait']);

/** Ease strings, plus the two that need arguments as objects: 'spring(.5, 800)', 'cubicBezier(...)'. */
function easeOf(e) {
  if (typeof e !== 'string') return e;
  const sm = /^spring\(\s*([-\d.]*)\s*(?:,\s*([\d.]+))?\s*\)$/.exec(e);
  if (sm) return spring({ bounce: sm[1] === '' ? 0.5 : +sm[1], ...(sm[2] ? { duration: +sm[2] } : {}) });
  const cb = /^cubicBezier\(([^)]*)\)$/.exec(e);
  if (cb) return cubicBezier(...cb[1].split(',').map(Number));
  return e;
}

/** Function-valued helpers written as data: { stagger, ...opts } and { random: [lo, hi], seed }. */
function dynamic(v, unit, key) {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    if ('stagger' in v) {
      const { stagger: step, ...opts } = v;
      const val = Array.isArray(step) ? step.map((x) => unit(key, x)) : unit(key, step);
      return stagger(val, opts);
    }
    if ('random' in v) {
      const [lo, hi] = v.random.map((x) => unit(key, x)), seed = v.seed ?? 1;
      const round = v.round;
      return (_, i) => { const r = lo + hash(i, seed, 11) * (hi - lo); return round ? Math.round(r) : r; };
    }
  }
  return null;
}

/** Convert one property value from JSON: units, keyframes, {to, from}, stagger, random. */
function propValue(key, v, unit) {
  const d = dynamic(v, unit, key);
  if (d) return d;
  if (Array.isArray(v)) {
    if (v.length && typeof v[0] === 'object' && v[0] !== null && !Array.isArray(v[0])) return v.map((kf) => keyframe(key, kf, unit));
    return v.map((x) => propValue(key, x, unit));
  }
  if (v && typeof v === 'object') return keyframe(key, v, unit);
  return unit(key, v);
}

function keyframe(key, kf, unit) {
  const out = {};
  for (const [k, x] of Object.entries(kf)) {
    if (k === 'to' || k === 'from') out[k] = propValue(key, x, unit);
    else if (k === 'ease') out[k] = easeOf(x);
    else out[k] = dynamic(x, unit, k) ?? x;
  }
  return out;
}

function buildTimeline(spec, resolveTargets, unit) {
  const tl = createTimeline({
    loop: spec.loop ?? false, alternate: spec.alternate ?? false,
    defaults: spec.defaults ? keyframe('', spec.defaults, unit) : {},
  });
  // Where each entry landed, for tools (the editor's track view): { kind, start, end }.
  const spans = (tl.entrySpans = []);
  (spec.timeline ?? []).forEach((e, n) => {
    const where = `timeline[${n}]`;
    try {
      const at = e.at && typeof e.at === 'object' ? dynamic(e.at, unit, 'delay') : e.at;
      if ('label' in e) { tl.label(e.label, at); spans[n] = { kind: 'label', start: tl.labels[e.label], end: tl.labels[e.label] }; return; }
      if ('wait' in e) { tl.add([], { duration: e.wait }, at); spans[n] = { kind: 'wait', start: tl.prevStart, end: tl.prevEnd }; return; }
      if (!('target' in e)) throw new Error('needs a "target", "label" or "wait"');
      const params = {};
      for (const [k, v] of Object.entries(e)) {
        if (ENTRY_KEYS.has(k)) continue;
        if (k === 'ease') params.ease = easeOf(v);
        else if (SETTING_KEYS.has(k)) params[k] = dynamic(v, unit, k) ?? v;
        else params[k] = propValue(k, v, unit);
      }
      const targets = resolveTargets(e.target);
      if (e.set) tl.set(targets, params, at); else tl.add(targets, params, at);
      spans[n] = { kind: e.set ? 'set' : 'tween', start: tl.prevStart, end: tl.prevEnd };
    } catch (err) {
      throw new Error(`${where}: ${err.message}`);
    }
  });
  return tl;
}

// ---- compositing ----------------------------------------------------------------------------

/** Coverage of a layer cell, 0..1: ink, or 1 for a glyph. */
const coverage = (layer, i) => (layer.glyph[i] ? 1 : Math.min(1, layer.ink[i]));

/**
 * Composite `layer` onto `dst`. alpha = opacity, times the mask's coverage when given.
 *   normal     ink = max, glyphs drawn over
 *   add        ink adds up
 *   subtract   ink is taken away; glyphs are cleared where the layer is dense
 *   erase      the layer cuts a hole: everything under it fades by its coverage
 *   replace    the layer replaces what's under it (weighted by alpha, so masks cut cleanly)
 *   difference |dst - layer|: overlapping ink cancels (big letters cut out of a blob), and
 *              a glyph over another glyph cancels too
 */
export function composite(dst, layer, { blend = 'normal', opacity = 1, mask = null, maskInvert = false, color = '' } = {}) {
  const n = dst.ink.length, D = dst.ink, G = dst.glyph, L = layer.ink, LG = layer.glyph;
  // A cell takes the layer's colour where the layer is what you see there. Layers drawn with
  // their own per-cell colours (a node that colours its own glyphs) keep those.
  const LC = layer.colored ? layer.color : null;
  const C = dst.color;
  const tint = (i) => { const c = (LC && LC[i]) || color; if (c || C[i]) { C[i] = c; if (c) dst.colored = true; } };
  for (let i = 0; i < n; i++) {
    let a = opacity;
    if (mask) { const m = coverage(mask, i); a *= maskInvert ? 1 - m : m; }
    if (a <= 0) continue;
    const l = Math.min(1, L[i]) * a, g = LG[i];
    if (!l && !g && blend !== 'replace') continue;
    switch (blend) {
      case 'add': if (l >= D[i] || (g && a >= 0.5)) tint(i); D[i] += l; if (g && a >= 0.5) G[i] = g; break;
      case 'subtract': D[i] = Math.max(0, D[i] - (g ? a : l)); if ((g ? a : l) >= 0.5) G[i] = ''; break;
      case 'erase': { const c = (g ? 1 : Math.min(1, L[i])) * a; D[i] *= 1 - c; if (c >= 0.5) G[i] = ''; break; }
      case 'replace': D[i] = D[i] * (1 - a) + l; if (a >= 0.5) { G[i] = g; tint(i); } break;
      case 'difference': {
        if (g && a >= 0.5) { if (G[i]) G[i] = ''; else { G[i] = g; tint(i); } } // two glyphs cancel
        else if (l) { if (l > D[i]) tint(i); D[i] = Math.abs(Math.min(1, D[i]) - l); }
        break;
      }
      case 'normal': default:
        if (l > D[i]) { D[i] = l; if (!G[i]) tint(i); }
        if (g && a >= 0.5) { G[i] = g; tint(i); }
    }
  }
  return dst;
}

/** A node's colour as CSS: a string as given, or hsl() from its animatable hue, sat, light. */
const colorOf = (node) => (node.hsl ? `hsl(${Math.round(node.hue)} ${Math.round(node.sat)}% ${Math.round(node.light)}%)` : node.color);

/** Pretty-print a scene with one node / timeline entry per line (diff-friendly, readable). */
export function formatScene(spec) {
  const body = Object.entries(spec).map(([k, v]) => (Array.isArray(v) && v.length && typeof v[0] === 'object'
    ? `  ${JSON.stringify(k)}: [\n${v.map((e) => `    ${JSON.stringify(e)}`).join(',\n')}\n  ]`
    : `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`));
  return `{\n${body.join(',\n')}\n}`;
}

// ---- loading --------------------------------------------------------------------------------

/**
 * loadScene(spec, { cols, rows, aspect }, { includes }) -> { name, timeline, nodes, byId, ramp, draw(surface) }
 * Nodes are plain objects: animate their numbers through `timeline`, or by hand. `includes` maps
 * names to scene specs, for clips that name another scene file (see collectIncludes).
 */
export function loadScene(spec, { cols, rows, aspect = 2 }, { includes = {}, stack = [] } = {}) {
  if (typeof spec === 'string') spec = JSON.parse(spec);
  const ctx = { cols, rows, aspect, includes, stack };
  const unit = unitResolver(ctx);
  const nodes = [], ids = new Map();
  const inputs = { ...(spec.inputs ?? {}) };
  const byId = (id) => {
    const node = ids.get(id);
    if (!node) throw new Error(`unknown node "${id}" (nodes: ${[...ids.keys()].join(', ') || 'none'})`);
    return node;
  };

  (spec.nodes ?? []).forEach((ns, n) => {
    const type = TYPES[ns.type];
    if (!type) throw new Error(`nodes[${n}]: unknown type "${ns.type}" (${NODE_TYPES.join(', ')})`);
    const id = ns.id ?? `${ns.type}${n}`;
    if (ids.has(id)) throw new Error(`nodes[${n}]: duplicate id "${id}"`);
    if (ns.blend && !BLEND_MODES.includes(ns.blend)) throw new Error(`node "${id}": unknown blend "${ns.blend}" (${BLEND_MODES.join(', ')})`);
    const node = {
      id, type: ns.type, visible: ns.visible ?? true, blend: ns.blend ?? 'normal',
      mask: ns.mask ?? null, maskInvert: !!ns.maskInvert, parts: {},
      ...type.defaults,
    };
    for (const k of Object.keys(type.defaults)) if (ns[k] !== undefined) node[k] = unit(k, ns[k]);
    // color: "#f2b84b" | "hsl(...)" | { "hue": 200, "sat": 70, "light": 60 } (then those animate)
    if (ns.color && typeof ns.color === 'object') Object.assign(node, { hsl: true, hue: 0, sat: 70, light: 60 }, ns.color);
    else node.color = ns.color ?? '';
    try { type.init?.(node, ns, ctx, unit, byId); }
    catch (err) { throw new Error(`node "${id}": ${err.message}`); }
    if (ns.bind) node.binds = bindingsOf(node, ns.bind, inputs, unit);
    nodes.push(node);
    ids.set(id, node);
  });
  for (const node of nodes) {
    if (node.mask) byId(node.mask);
    for (const id of node.collide ?? []) {
      if (SIMS[byId(id).type]) throw new Error(`node "${node.id}": can't collide with "${id}", another simulation`);
    }
  }

  /** 'id' -> the node; 'id.part' -> its group (chars, words, lines, letters); arrays concatenate. */
  const resolveTargets = (t) => {
    if (Array.isArray(t)) return t.flatMap(resolveTargets);
    const [id, part] = String(t).split('.');
    const node = byId(id);
    if (!part) return [node];
    const group = node.parts[part];
    if (!group) throw new Error(`node "${id}" has no part "${part}" (${Object.keys(node.parts).join(', ') || 'none'})`);
    return group;
  };

  const timeline = buildTimeline(spec, resolveTargets, unit);
  const bound = nodes.filter((n) => n.binds);
  const layers = new Map();

  // Simulations keep the timeline running for their duration (added last, at an absolute time,
  // so they only stretch the length and never move entries that are placed relative to others).
  const sims = nodes.filter((n) => SIMS[n.type]);
  for (const n of sims) {
    const end = n.simStart + n.simDuration;
    if (end > timeline.iterationDuration) timeline.add([], { duration: end }, 0);
  }
  for (const n of nodes) if (n.type === 'clip') {
    const end = n.clipStart + n.clipLength / n.clipSpeed;
    if (end > timeline.iterationDuration) timeline.add([], { duration: end }, 0);
  }

  /**
   * Build the simulations, the first time the scene draws. Obstacles are the listed nodes drawn
   * at one fixed time (so a step never depends on what's on screen now), cell coverage >= 0.5.
   */
  const ensureSims = (surface) => {
    for (const node of sims) {
      if (node.sim && node.simSize === `${surface.cols}x${surface.rows}`) continue;
      let solid = null;
      if (node.collide.length) {
        const saved = timeline.currentTime, cb = timeline.onUpdate;
        timeline.onUpdate = null;
        timeline.seek(node.collideAt);
        const tmp = new Surface(surface.cols, surface.rows, surface.aspect);
        for (const id of node.collide) {
          const o = byId(id);
          TYPES[o.type].draw(o, tmp, { time: timeline.currentTime, aspect: surface.aspect, local: node.collideAt, timeline });
        }
        timeline.seek(saved);
        timeline.onUpdate = cb;
        solid = new Uint8Array(tmp.ink.length);
        for (let i = 0; i < solid.length; i++) solid[i] = coverage(tmp, i) >= 0.5 ? 1 : 0;
        node.solid = solid;
      }
      buildSim(node, timeline, { cols: surface.cols, rows: surface.rows, aspect: surface.aspect }, solid);
      node.simSize = `${surface.cols}x${surface.rows}`;
    }
  };

  /** Cell coverage of a node's layer from the last draw (0 if it hasn't been drawn). */
  const cover = (id, x, y) => {
    const l = layers.get(id);
    if (!l || x < 0 || y < 0 || x >= l.cols || y >= l.rows) return 0;
    return coverage(l, y * l.cols + x);
  };

  return {
    name: spec.name ?? 'scene', ramp: spec.ramp, timeline, nodes, byId,
    /** Live values for bindings ("inputs" in the spec): set them from anything, every frame. */
    inputs,
    /** Where each timeline entry starts and ends, in ms: [{ kind, start, end }], by index. */
    entries: timeline.entrySpans,
    layers,
    /** Bounding box in cells { x0, y0, x1, y1 } (exclusive ends) of what a node drew last, or null. */
    bounds(id) {
      const l = layers.get(id);
      if (!l) return null;
      let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
      for (let y = 0; y < l.rows; y++) for (let x = 0; x < l.cols; x++) {
        if (coverage(l, y * l.cols + x) < 0.05) continue;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
    },
    /**
     * The topmost visible node drawn at (or within `radius` cells of) a cell, or null.
     * Hidden nodes (masks) only count when `hidden` is true.
     */
    hitTest(x, y, { radius = 1, hidden = false } = {}) {
      x = Math.floor(x); y = Math.floor(y);
      // Ripples cover the whole stage, so they only win when nothing else is there.
      for (const pass of [false, true]) for (let r = 0; r <= radius; r++) {
        for (let k = nodes.length - 1; k >= 0; k--) {
          const node = nodes[k];
          if ((node.type === 'ripple') !== pass) continue;
          if ((!node.visible && !hidden) || node.opacity <= 0 || node.blend === 'erase') continue;
          for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) === r && cover(node.id, x + dx, y + dy) >= 0.2) return node;
          }
        }
      }
      return null;
    },
    /** Render every node into its own layer, then composite the visible ones onto `surface`. */
    draw(surface) {
      const time = timeline.currentTime, local = timeline.mapTime(time)[0];
      if (sims.length) ensureSims(surface);
      // Bindings apply on top of what the timeline wrote, for this draw only (then the timeline's
      // values come back, so 'add' and 'mul' never pile up between frames).
      const restore = [];
      for (const node of bound) for (const b of node.binds) {
        restore.push([node, b.prop, node[b.prop]]);
        const v = Number(inputs[b.input]) || 0, m = b.lo + v * (b.hi - b.lo);
        node[b.prop] = b.mode === 'add' ? node[b.prop] + m : b.mode === 'mul' ? node[b.prop] * m : m;
      }
      for (const node of nodes) {
        let layer = layers.get(node.id);
        if (!layer || layer.cols !== surface.cols || layer.rows !== surface.rows) {
          layer = new Surface(surface.cols, surface.rows, surface.aspect);
          layers.set(node.id, layer);
        }
        layer.clear();
        TYPES[node.type].draw(node, layer, { time, local, timeline, aspect: surface.aspect });
      }
      for (const node of nodes) {
        if (!node.visible || node.opacity <= 0) continue;
        composite(surface, layers.get(node.id), {
          blend: node.blend, opacity: node.opacity,
          mask: node.mask ? layers.get(node.mask) : null, maskInvert: node.maskInvert,
          color: colorOf(node),
        });
      }
      for (const [node, prop, v] of restore) node[prop] = v;
      return surface;
    },
  };
}
