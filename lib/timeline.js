// A seekable tween engine with anime.js v4-style API: animate(), createTimeline(), .add(), .label(), .set().
//
// The key design rule: everything is a pure function of time. A timeline stores tweens
// (from, to, start, duration, ease) and seek(t) recomputes every animated property from scratch,
// so scrubbing, reversing, looping and alternating are all just different mappings of t.
// No DOM here: targets are plain JS objects, and whoever draws reads their properties.
import { parseEase } from './ease.js';

const SETTINGS = new Set([
  'duration', 'delay', 'ease', 'loop', 'alternate', 'reversed', 'autoplay',
  'modifier', 'onUpdate', 'onComplete', 'onLoop', 'playbackRate', 'defaults',
]);

const relative = (base, v) => {
  if (typeof v !== 'string') return v;
  const m = /^([+\-*])=(-?[\d.]+)$/.exec(v.trim());
  if (!m) return Number(v);
  const n = Number(m[2]);
  return m[1] === '+' ? base + n : m[1] === '-' ? base - n : base * n;
};

export class Timeline {
  constructor({ defaults = {}, loop = 0, alternate = false, reversed = false, autoplay = true,
                playbackRate = 1, onUpdate, onComplete, onLoop } = {}) {
    this.defaults = defaults;
    this.loop = loop;
    this.alternate = alternate;
    this.reversed = reversed;
    this.playbackRate = playbackRate;
    this.onUpdate = onUpdate;
    this.onComplete = onComplete;
    this.onLoop = onLoop;

    this.tweens = [];
    this.groups = new Map(); // target -> Map(prop -> tweens sorted by start)
    this.labels = {};
    this.iterationDuration = 0;
    this.prevStart = 0; // start of the last added child, for '<<'
    this.prevEnd = 0;   // end of the last added child, for '<'

    this.currentTime = 0;
    this.iteration = 0;
    this.paused = !autoplay;
    this.completed = false;
  }

  get iterations() { return this.loop === true ? Infinity : (this.loop | 0) + 1; }
  /** Total length in ms (Infinity for loop: true). */
  get duration() { return this.iterations === Infinity ? Infinity : this.iterationDuration * this.iterations; }
  /** Length of one visible cycle: one iteration, or there-and-back when alternating. */
  get cycle() { return this.iterationDuration * (this.alternate && this.iterations > 1 ? 2 : 1); }
  get progress() { return this.duration === Infinity ? (this.currentTime % this.cycle) / this.cycle : this.currentTime / this.duration; }

  // ---- building -------------------------------------------------------------------------

  /** Resolve a time position: 500, '+=100', '-=100', '*=.5', '<', '<<', '<+=250', 'label', 'label-=100'. */
  position(pos) {
    if (pos === undefined) return this.iterationDuration;
    if (typeof pos === 'number') return pos;
    let s = String(pos).trim(), base;
    if (s.startsWith('<<')) { base = this.prevStart; s = s.slice(2); }
    else if (s.startsWith('<')) { base = this.prevEnd; s = s.slice(1); }
    else {
      const m = /^(.*?)([+\-*]=-?[\d.]+)?$/.exec(s);
      if (m[1]) {
        if (!(m[1] in this.labels)) throw new Error(`Unknown label "${m[1]}"`);
        base = this.labels[m[1]];
      } else base = this.iterationDuration;
      s = m[2] || '';
    }
    return s ? relative(base, s) : base;
  }

  label(name, pos) {
    this.labels[name] = Math.max(0, this.position(pos));
    return this;
  }

  /** set(targets, props, position): jump to values instantly at a time. */
  set(targets, props, pos) {
    return this.add(targets, { ...props, duration: 0 }, pos);
  }

  /**
   * add(targets, params, position)
   * params: property values plus tween settings (duration, delay, ease, modifier, loop, alternate).
   * A property value can be: 100 | '+=20' | [from, to] | fn(target, i, total) |
   *   { to, from, duration, delay, ease, modifier } | an array of those objects (keyframes).
   * position may be a stagger() function to offset each target's start.
   */
  add(targets, params = {}, pos) {
    const list = Array.isArray(targets) ? targets : [targets];
    const n = list.length;
    const end = this.iterationDuration;
    const startFor = typeof pos === 'function'
      ? (t, i) => end + pos(t, i, n)
      : (() => { const s = Math.max(0, this.position(pos)); return () => s; })();

    const p = { ...this.defaults, ...params };
    const val = (v, t, i) => (typeof v === 'function' ? v(t, i, n) : v);
    const added = [];

    list.forEach((target, i) => {
      const base = startFor(target, i) + (val(p.delay, target, i) || 0);
      const dur0 = val(p.duration, target, i) ?? 1000;
      for (const prop of Object.keys(p)) {
        if (SETTINGS.has(prop)) continue;
        let spec = val(p[prop], target, i);
        const frames = Array.isArray(spec) && spec.length && typeof spec[0] === 'object' && !Array.isArray(spec[0]) ? spec : [spec];
        let t0 = base;
        for (let kf of frames) {
          if (kf === null || typeof kf !== 'object' || Array.isArray(kf)) kf = { to: kf };
          const f = (k) => val(kf[k], target, i);
          let to = f('to'), from = f('from');
          if (Array.isArray(to)) [from, to] = to;
          const prev = this.valueBefore(target, prop);
          from = from === undefined ? prev : relative(prev, from);
          to = to === undefined ? from : relative(from, to);
          const ease = parseEase(f('ease') ?? p.ease);
          let dur = f('duration') ?? (frames.length > 1 ? dur0 / frames.length : dur0);
          if (ease.settlingDuration && f('duration') === undefined) dur = ease.settlingDuration;
          const start = t0 + (f('delay') || 0);
          const tw = { target, prop, from: +from, to: +to, start, dur, ease, mod: f('modifier') ?? p.modifier };
          this.insert(tw);
          added.push(tw);
          t0 = start + dur;
        }
      }
    });

    // Finite loops inside a timeline are flattened into copies (alternate copies run backwards).
    const loops = p.loop === true ? 1 : (p.loop | 0) + 1;
    if (added.length && loops > 1) {
      const s0 = Math.min(...added.map((t) => t.start));
      const D = Math.max(...added.map((t) => t.start + t.dur)) - s0;
      for (let k = 1; k < loops; k++) {
        for (const tw of added.slice(0, added.length)) {
          if (tw.copyOf) continue;
          const back = p.alternate && k % 2 === 1;
          const e = tw.ease;
          this.insert({
            ...tw, copyOf: tw,
            start: s0 + k * D + (back ? D - (tw.start - s0) - tw.dur : tw.start - s0),
            from: back ? tw.to : tw.from, to: back ? tw.from : tw.to,
            ease: back ? (q) => 1 - e(1 - q) : e,
          });
        }
      }
      for (const tw of this.tweens.slice(-added.length * (loops - 1))) added.push(tw);
    }

    if (added.length) {
      this.prevStart = Math.min(...added.map((t) => t.start));
      this.prevEnd = Math.max(...added.map((t) => t.start + t.dur));
    } else {
      // No properties: a plain timer, e.g. add([], { duration: 500 }) to hold for half a second.
      this.prevStart = startFor(list[0], 0);
      this.prevEnd = this.prevStart + (p.delay || 0) + (p.duration || 0);
    }
    this.iterationDuration = Math.max(this.iterationDuration, this.prevEnd);
    for (const g of this.groups.values()) for (const arr of g.values()) arr.sort((a, b) => a.start - b.start);
    this.render();
    return this;
  }

  insert(tw) {
    this.tweens.push(tw);
    let g = this.groups.get(tw.target);
    if (!g) this.groups.set(tw.target, (g = new Map()));
    let arr = g.get(tw.prop);
    if (!arr) {
      g.set(tw.prop, (arr = []));
    }
    arr.push(tw);
  }

  /** The value a property ends on, given everything added so far (its starting point for the next tween). */
  valueBefore(target, prop) {
    const arr = this.groups.get(target)?.get(prop);
    if (!arr || !arr.length) return Number(target[prop]) || 0;
    let last = arr[0];
    for (const t of arr) if (t.start + t.dur >= last.start + last.dur) last = t;
    return last.to;
  }

  // ---- playback ---------------------------------------------------------------------------

  /** Map timeline time to [time inside one forward iteration, iteration index]. Pure. */
  mapTime(t) {
    const D = this.iterationDuration;
    if (D <= 0) return [0, 0];
    let iter = Math.floor(t / D), local = t - iter * D;
    if (iter >= this.iterations) { iter = this.iterations - 1; local = D; }
    if (this.alternate && iter % 2 === 1) local = D - local;
    if (this.reversed) local = D - local;
    return [local, iter];
  }

  render() {
    const [t, iter] = this.mapTime(this.currentTime);
    this.iteration = iter;
    for (const g of this.groups.values()) for (const arr of g.values()) write(arr, t);
    this.onUpdate?.(this);
    return this;
  }

  /**
   * The value a property would have at any timeline time, without touching the target.
   * Handy for motion trails and ghosts: sample a few milliseconds into the past.
   */
  sample(target, prop, time) {
    const arr = this.groups.get(target)?.get(prop);
    if (!arr) return target[prop];
    return valueAt(arr, this.mapTime(Math.max(0, Math.min(time, this.duration)))[0]);
  }

  seek(time) {
    this.currentTime = Math.max(0, Math.min(time, this.duration));
    this.completed = this.currentTime >= this.duration;
    return this.render();
  }

  /** Advance by dt milliseconds of real time (the stage calls this every frame). */
  tick(dt) {
    if (this.paused) return this;
    const before = this.iteration;
    this.currentTime += dt * this.playbackRate;
    if (this.currentTime >= this.duration) {
      this.currentTime = this.duration;
      this.paused = true;
      this.completed = true;
      this.render();
      this.onComplete?.(this);
      return this;
    }
    this.render();
    if (this.iteration !== before) this.onLoop?.(this);
    return this;
  }

  play() { if (this.completed) this.restart(); this.paused = false; return this; }
  pause() { this.paused = true; return this; }
  restart() { this.completed = false; this.paused = false; return this.seek(0); }
}

function valueAt(arr, t) {
  let tw = arr[0];
  let p = 0;
  if (t >= tw.start) {
    for (let k = 1; k < arr.length && arr[k].start <= t; k++) tw = arr[k];
    p = tw.dur > 0 ? Math.min(1, (t - tw.start) / tw.dur) : 1;
  }
  const v = tw.from + (tw.to - tw.from) * tw.ease(p);
  return tw.mod ? tw.mod(v) : v;
}

function write(arr, t) {
  arr[0].target[arr[0].prop] = valueAt(arr, t);
}

export const createTimeline = (params) => new Timeline(params);

/** animate(targets, params): a one-child timeline whose playback settings come from params. */
export function animate(targets, params = {}) {
  const { loop, alternate, reversed, autoplay, playbackRate, onUpdate, onComplete, onLoop, ...rest } = params;
  const tl = new Timeline({ loop, alternate, reversed, autoplay, playbackRate, onUpdate, onComplete, onLoop });
  return tl.add(targets, rest, 0);
}
