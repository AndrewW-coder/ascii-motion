// Easing functions, named like anime.js v4: 'linear', 'in', 'out(3)', 'inOutQuad', 'outElastic(1, .3)', ...
// Every ease maps progress 0..1 to 0..1 (it may overshoot in between, but ease(0)=0 and ease(1)=1).

const PI = Math.PI;

const power = (p) => (t) => Math.pow(t, p);
const IN = {
  Quad: () => power(2),
  Cubic: () => power(3),
  Quart: () => power(4),
  Quint: () => power(5),
  Sine: () => (t) => 1 - Math.cos((t * PI) / 2),
  Expo: () => (t) => (t <= 0 ? 0 : Math.pow(2, 10 * t - 10)),
  Circ: () => (t) => 1 - Math.sqrt(1 - t * t),
  Bounce: () => (t) => 1 - outBounce(1 - t),
  Back: (s = 1.70158) => (t) => t * t * ((s + 1) * t - s),
  Elastic: (amplitude = 1, period = 0.3) => {
    const a = Math.max(1, amplitude);
    const s = (period / (2 * PI)) * Math.asin(1 / a);
    return (t) => (t <= 0 || t >= 1 ? t : -a * Math.pow(2, 10 * (t - 1)) * Math.sin(((t - 1 - s) * 2 * PI) / period));
  },
};

function outBounce(t) {
  const n = 7.5625, d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
}

// Build the four variants from an "in" curve.
const variants = {
  in: (f) => f,
  out: (f) => (t) => 1 - f(1 - t),
  inOut: (f) => (t) => (t < 0.5 ? f(2 * t) / 2 : 1 - f(2 - 2 * t) / 2),
  outIn: (f) => (t) => (t < 0.5 ? (1 - f(1 - 2 * t)) / 2 : (f(2 * t - 1) + 1) / 2),
};

export const linear = (t) => t;

/** steps(n): jump in n equal steps (like CSS steps(n, end)). */
export function steps(n = 10, fromStart = false) {
  return (t) => {
    if (t >= 1) return 1;
    return (fromStart ? Math.ceil(t * n) : Math.floor(t * n)) / n;
  };
}

/** cubicBezier(x1, y1, x2, y2), solved for x with Newton steps then bisection. */
export function cubicBezier(x1, y1, x2, y2) {
  const A = (a, b) => 1 - 3 * b + 3 * a, B = (a, b) => 3 * b - 6 * a, C = (a) => 3 * a;
  const at = (t, a, b) => ((A(a, b) * t + B(a, b)) * t + C(a)) * t;
  const slope = (t, a, b) => 3 * A(a, b) * t * t + 2 * B(a, b) * t + C(a);
  const solve = (x) => {
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = at(t, x1, x2) - x, d = slope(t, x1, x2);
      if (Math.abs(err) < 1e-6) return t;
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    let lo = 0, hi = 1;
    t = x;
    for (let i = 0; i < 30; i++) {
      const v = at(t, x1, x2);
      if (Math.abs(v - x) < 1e-6) break;
      if (v < x) lo = t; else hi = t;
      t = (lo + hi) / 2;
    }
    return t;
  };
  return (t) => (t <= 0 ? 0 : t >= 1 ? 1 : at(solve(t), y1, y2));
}

/**
 * spring({ bounce, duration }): a closed-form damped spring, so it can be evaluated at any time
 * (and therefore scrubbed). `duration` is the perceived duration in ms; the returned ease carries
 * `settlingDuration` (ms), which animate() uses as the tween duration, like anime.js does.
 */
export function spring({ bounce = 0.5, duration = 628 } = {}) {
  const p = springParams({ bounce, duration });
  const x = (t) => 1 + springState(-1, 0, t, p)[0];
  let settle = 0;
  for (let t = 0; t < 10; t += 0.005) if (Math.abs(1 - x(t)) > 0.001) settle = t + 0.005;
  const settleS = Math.max(settle, 0.05);
  const ease = (p) => (p <= 0 ? 0 : p >= 1 ? 1 : x(p * settleS));
  ease.settlingDuration = Math.round(settleS * 1000);
  return ease;
}

/** Natural frequency (rad/s) and damping ratio for a SwiftUI-style { bounce, duration } spring. */
export function springParams({ bounce = 0.5, duration = 628 } = {}) {
  const w0 = (2 * PI) / (Math.max(10, duration) / 1000);
  const zeta = bounce >= 0 ? 1 - Math.min(bounce, 0.99) : 1 / (1 + Math.max(bounce, -0.99));
  return { w0, zeta };
}

/**
 * Closed-form damped spring. x0 = displacement from the target, v0 = velocity (units/s),
 * t in seconds. Returns [displacement, velocity] at time t. Exact for any t, so it can be
 * seeked as well as ticked, and a retarget can carry the current velocity into a new spring.
 */
export function springState(x0, v0, t, { w0, zeta }) {
  if (t <= 0) return [x0, v0];
  if (zeta < 1) {
    const a = zeta * w0, wd = w0 * Math.sqrt(1 - zeta * zeta);
    const A = x0, B = (v0 + a * x0) / wd;
    const e = Math.exp(-a * t), c = Math.cos(wd * t), s = Math.sin(wd * t);
    return [e * (A * c + B * s), e * ((B * wd - a * A) * c - (A * wd + a * B) * s)];
  }
  if (zeta === 1) {
    const e = Math.exp(-w0 * t), k = v0 + w0 * x0;
    return [e * (x0 + k * t), e * (k - w0 * (x0 + k * t))];
  }
  const r = Math.sqrt(zeta * zeta - 1), r1 = -w0 * (zeta - r), r2 = -w0 * (zeta + r);
  const c2 = (v0 - r1 * x0) / (r2 - r1), c1 = x0 - c2;
  const e1 = Math.exp(r1 * t), e2 = Math.exp(r2 * t);
  return [c1 * e1 + c2 * e2, c1 * r1 * e1 + c2 * r2 * e2];
}

const cache = new Map();

/** Turn an ease name, function or undefined into an ease function. */
export function parseEase(e, fallback = 'out(2)') {
  if (typeof e === 'function') return e;
  const name = (e ?? fallback).replace(/\s+/g, '');
  if (cache.has(name)) return cache.get(name);
  let f;
  if (name === 'linear' || name === 'none') f = linear;
  else {
    const m = /^(inOut|outIn|in|out)([A-Z][a-z]+)?(?:\(([^)]*)\))?$/.exec(name);
    const sm = /^steps\((\d+)\)$/.exec(name);
    if (sm) f = steps(+sm[1]);
    else if (m) {
      const [, variant, kind, argStr] = m;
      const args = argStr ? argStr.split(',').map(Number) : [];
      let base;
      if (!kind) base = power(args.length ? args[0] : 1.675);
      else if (IN[kind]) base = IN[kind](...args);
      if (base) f = variants[variant](base);
    }
  }
  if (!f) throw new Error(`Unknown ease "${e}"`);
  cache.set(name, f);
  return f;
}

/** Names worth showing off in the easing gallery. */
export const EASE_NAMES = [
  'linear', 'inOut', 'outQuad', 'inOutCubic', 'outExpo', 'inOutCirc',
  'outBack', 'inOutBack', 'outBounce', 'outElastic(1, .3)', 'inOutElastic',
];
