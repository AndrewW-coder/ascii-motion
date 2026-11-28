// Simulations that scrub. A simulation is stateful, but the engine's rule is that everything is a
// function of time, so a simulation here is defined as: the initial state plus exactly
// floor(t / dt) fixed steps. Every step is deterministic (randomness comes from hash(step, ...),
// parameters are sampled from the timeline at the step's own time), so the state at a time is
// always the same however you got there: playing forwards, jumping, or scrubbing backwards.
//
// Going forwards just keeps stepping. Going backwards restores the nearest checkpoint at or
// before the target and steps forwards from it. Checkpoints are taken every `every` steps at the
// furthest point computed so far; when there are too many, every other one is dropped.
import { hash } from './util.js';
import { strokeChar } from './path.js';

/**
 * @param {object} o
 *   init()                    -> state (plain data: numbers and typed arrays)
 *   step(state, i, dt)        advance the state from step i to i + 1 (dt in ms), in place
 *   dt                        ms per step (default 1000 / 60)
 *   every                     steps between checkpoints (default 30)
 *   maxCheckpoints            (default 120)
 * @returns {{ stateAt(t: number): object, dt: number, readonly step: number, readonly checkpoints: number }}
 */
export function createSimulation({ init, step, dt = 1000 / 60, every = 30, maxCheckpoints = 120, maxSteps = 200000 }) {
  let spacing = every;
  const first = init();
  let checkpoints = [{ n: 0, s: structuredClone(first) }];
  let cur = first, at = 0;

  function stateAt(t) {
    const target = Math.max(0, Math.min(maxSteps, Math.floor(t / dt + 1e-9)));
    if (target < at) {
      let lo = 0, hi = checkpoints.length - 1; // latest checkpoint <= target
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (checkpoints[mid].n <= target) lo = mid; else hi = mid - 1; }
      cur = structuredClone(checkpoints[lo].s);
      at = checkpoints[lo].n;
    }
    while (at < target) {
      step(cur, at, dt);
      at++;
      if (at % spacing === 0 && at > checkpoints.at(-1).n) {
        checkpoints.push({ n: at, s: structuredClone(cur) });
        if (checkpoints.length > maxCheckpoints) { spacing *= 2; checkpoints = checkpoints.filter((c) => c.n % spacing === 0); }
      }
    }
    return cur;
  }
  return { stateAt, dt, get step() { return at; }, get checkpoints() { return checkpoints.length; } };
}

// ---- models -------------------------------------------------------------------------------------
// A model is { dt, init(P), step(state, i, dt, P), draw(state, surface, P) }. P(name) reads a
// parameter at the right time: the step's time while stepping, the current time while drawing.
// `solid` (optional) is a Uint8Array over the stage's cells: 1 where something blocks the sim.

/**
 * Falling sand: a cellular automaton on a grid of 2 x 2 grains per cell. Grains pour from an
 * emitter (x, y, spread, rate in grains per second), fall, slide off each other (down one grain
 * for every two across, so piles slump to a low slope) and pile up on
 * the floor and on `solid` cells. `drain` >= 0.5 opens the floor.
 * Each grain keeps the colour index it was poured with (state.paint, 1..255); with a `palette`
 * (CSS colours, index 1 first) a cell is drawn in the colour most of its grains have.
 */
export function sandModel({ cols, rows, solid = null, seed = 1, palette = null }) {
  const W = cols * 2, H = rows * 2;
  const wall = new Uint8Array(W * H);
  if (solid) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) wall[y * W + x] = solid[(y >> 1) * cols + (x >> 1)];
  return {
    dt: 1000 / 60,
    init: () => ({ g: new Uint8Array(W * H), rowCount: new Uint16Array(H), acc: 0, paint: 1 }),
    step(s, i, dt, P) {
      const { g, rowCount: rc } = s;
      // Emit.
      s.acc += (Math.max(0, P('rate')) * dt) / 1000;
      const ex = P('x'), ey = P('y'), spread = P('spread');
      for (let k = 0; s.acc >= 1; k++, s.acc--) {
        const gx = Math.floor((ex + (hash(i, k, seed) - 0.5) * spread) * 2), gy = Math.floor(ey * 2);
        if (gx < 0 || gx >= W || gy < 0 || gy >= H) continue;
        const j = gy * W + gx;
        if (!g[j] && !wall[j]) { g[j] = s.paint || 1; rc[gy]++; }
      }
      // Fall, bottom row first so a grain moves at most once per step.
      const drain = P('drain') >= 0.5;
      if (drain && rc[H - 1]) { g.fill(0, (H - 1) * W); rc[H - 1] = 0; }
      const ltr = i & 1;
      for (let y = H - 2; y >= 0; y--) {
        if (!rc[y]) continue;
        const below = (y + 1) * W;
        for (let n = 0; n < W; n++) {
          const x = ltr ? n : W - 1 - n, j = y * W + x;
          if (!g[j]) continue;
          let to = -1;
          if (!g[below + x] && !wall[below + x]) to = below + x;
          else {
            const row = y * W;
            const l = x > 0 && !g[below + x - 1] && !wall[below + x - 1] && !g[row + x - 1] && !wall[row + x - 1];
            const r = x < W - 1 && !g[below + x + 1] && !wall[below + x + 1] && !g[row + x + 1] && !wall[row + x + 1];
            if (l && r) to = below + x + (hash(i, j, seed + 7) < 0.5 ? -1 : 1);
            else if (l) to = below + x - 1;
            else if (r) to = below + x + 1;
            else {
              // Slump: a grain can also slide two grains across and one down. That gives a pile
              // half the steepness (cells are twice as tall as wide, so it reads as about 45 deg).
              const free = (k) => !g[k] && !wall[k];
              const l2 = x > 1 && free(row + x - 1) && free(row + x - 2) && free(below + x - 2);
              const r2 = x < W - 2 && free(row + x + 1) && free(row + x + 2) && free(below + x + 2);
              if (l2 && r2) to = below + x + (hash(i, j, seed + 7) < 0.5 ? -2 : 2);
              else if (l2) to = below + x - 2;
              else if (r2) to = below + x + 2;
            }
          }
          if (to >= 0) { g[to] = g[j]; g[j] = 0; rc[y]--; rc[y + 1]++; }
        }
      }
    },
    draw(s, surface) {
      const { g } = s;
      for (let cy = 0; cy < rows; cy++) {
        if (!s.rowCount[cy * 2] && !s.rowCount[cy * 2 + 1]) continue;
        for (let cx = 0; cx < cols; cx++) {
          const j = cy * 2 * W + cx * 2;
          const a = g[j], b = g[j + 1], c = g[j + W], d = g[j + W + 1];
          const n = (a > 0) + (b > 0) + (c > 0) + (d > 0);
          if (!n) continue;
          surface.max(cx, cy, n / 4);
          if (palette) {
            // The colour most of the cell's grains have (ties: the first one found).
            let best = 0, most = 0;
            for (const v of [a, b, c, d]) if (v && v !== best) { const k = (v === a) + (v === b) + (v === c) + (v === d); if (k > most) { most = k; best = v; } }
            surface.setColor(cy * cols + cx, palette[(best - 1) % palette.length]);
          }
        }
      }
    },
  };
}

/**
 * Ripples: the 2D wave equation on the cell grid (vertical neighbours weighted by 1 / aspect^2,
 * so rings come out round). Sources: an oscillator at (x, y) with amplitude and frequency (Hz),
 * random raindrops (rain per second, strength), and timed drops [{ at, x, y, strength }].
 * Solid cells reflect. damping is the share of energy lost per second.
 */
export function rippleModel({ cols, rows, aspect = 2, solid = null, seed = 1, drops = [] }) {
  const n = cols * rows, wy = 1 / (aspect * aspect), c2 = 0.45;
  const splash = (h, x, y, v) => {
    const cx = Math.round(x), cy = Math.round(y);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) {
      const px = cx + dx, py = cy + dy;
      if (px < 1 || py < 1 || px >= cols - 1 || py >= rows - 1) continue;
      h[py * cols + px] -= v * Math.exp(-(dx * dx + dy * dy * aspect * aspect) / 3);
    }
  };
  return {
    dt: 1000 / 60,
    init: () => ({ p: new Float32Array(n), c: new Float32Array(n), acc: 0 }),
    step(s, i, dt, P) {
      const t = i * dt, sec = dt / 1000;
      const { c } = s;
      const amp = P('amplitude');
      if (amp) {
        const x = Math.round(P('x')), y = Math.round(P('y'));
        if (x > 0 && y > 0 && x < cols - 1 && y < rows - 1) c[y * cols + x] = amp * Math.sin(2 * Math.PI * P('frequency') * (t / 1000));
      }
      s.acc += Math.max(0, P('rain')) * sec;
      for (let k = 0; s.acc >= 1; k++, s.acc--) splash(c, 1 + hash(i, k, seed) * (cols - 2), 1 + hash(i, k, seed + 3) * (rows - 2), P('strength'));
      for (const d of drops) if (d.at >= t && d.at < t + dt) splash(c, d.x, d.y, d.strength ?? 1);
      // next = 2c - p + c2 * laplacian, written over p (each p[i] is only read at i), then swapped.
      const keep = Math.pow(1 - Math.min(0.99, Math.max(0, P('damping'))), sec);
      const { p } = s;
      for (let y = 1; y < rows - 1; y++) {
        for (let x = 1, j = y * cols + 1; x < cols - 1; x++, j++) {
          if (solid && solid[j]) { p[j] = 0; continue; }
          const lap = c[j - 1] + c[j + 1] - 2 * c[j] + (c[j - cols] + c[j + cols] - 2 * c[j]) * wy;
          p[j] = (2 * c[j] - p[j] + c2 * lap) * keep;
        }
      }
      s.p = c; s.c = p;
    },
    draw(s, surface, P) {
      const gain = P('gain'), { c } = s, ink = surface.ink;
      for (let j = 0; j < n; j++) { const v = Math.abs(c[j]) * gain; if (v > 0.04 && v > ink[j]) ink[j] = Math.min(1, v); }
    },
  };
}

/**
 * Cloth: a grid of points (grid: [nx, ny]) joined by distance constraints (Verlet). Pinned
 * points follow the node: top edge from (x, y), w wide, so tweening x / y drags the cloth.
 * gravity in rows / s^2, wind in cells / s^2 (gust adds noise). pin: top | corners | left | none.
 * state.hold (a point index, -1 for none) is held at (state.hx, state.hy / aspect) like a pin, so a
 * pointer can pick the cloth up; on letting go it keeps the velocity it was moved with.
 */
export function clothModel({ aspect = 2, grid = [12, 7], pin = 'top', seed = 1, style = 'lines' }) {
  const [nx, ny] = grid.map((v) => Math.max(2, Math.round(v)));
  const N = nx * ny;
  const pinned = new Uint8Array(N);
  for (let k = 0; k < nx; k++) {
    if (pin === 'top' || (pin === 'corners' && (k === 0 || k === nx - 1))) pinned[k] = 1;
  }
  if (pin === 'left') for (let r = 0; r < ny; r++) pinned[r * nx] = 1;
  // Rest positions in aspect-corrected units (y * aspect), from the node's x, y, w, h.
  const frame = (P) => ({ x: P('x'), y: P('y'), w: P('w'), h: P('h') });
  const pinTo = (f, X, Y, k) => { X[k] = f.x + (f.w * (k % nx)) / (nx - 1); Y[k] = (f.y + (f.h * ((k / nx) | 0)) / (ny - 1)) * aspect; };
  return {
    dt: 1000 / 60,
    init(P) {
      const px = new Float32Array(N), py = new Float32Array(N);
      const f = frame(P);
      for (let k = 0; k < N; k++) pinTo(f, px, py, k);
      return { px, py, ox: px.slice(), oy: py.slice(), hold: -1, hx: 0, hy: 0 };
    },
    step(s, i, dt, P) {
      const { px, py, ox, oy } = s, sec = dt / 1000, hold = s.hold ?? -1;
      const fixed = (k) => pinned[k] || k === hold;
      const g = P('gravity') * aspect, wind = P('wind'), gust = P('gust');
      for (let k = 0; k < N; k++) {
        if (fixed(k)) continue;
        const w = wind + gust * (hash((i / 20) | 0, k % 3, seed) - 0.5) * 2;
        const vx = (px[k] - ox[k]) * 0.985, vy = (py[k] - oy[k]) * 0.985;
        ox[k] = px[k]; oy[k] = py[k];
        px[k] += vx + w * sec * sec; py[k] += vy + g * sec * sec;
      }
      const f = frame(P), dx0 = f.w / (nx - 1), dy0 = (f.h * aspect) / (ny - 1);
      for (let it = 0; it < 6; it++) {
        for (let k = 0; k < N; k++) if (pinned[k]) pinTo(f, px, py, k);
        if (hold >= 0) { px[hold] = s.hx; py[hold] = s.hy; }
        for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
          const k = r * nx + c;
          if (c < nx - 1) link(px, py, k, k + 1, dx0);
          if (r < ny - 1) link(px, py, k, k + nx, dy0);
        }
      }
      for (let k = 0; k < N; k++) if (pinned[k] && k !== hold) { pinTo(f, px, py, k); ox[k] = px[k]; oy[k] = py[k]; }
      if (hold >= 0) { ox[hold] = px[hold]; oy[hold] = py[hold]; px[hold] = s.hx; py[hold] = s.hy; } // moved by the hand: that's its velocity on release
      function link(X, Y, a, b, len) {
        const dx = X[b] - X[a], dy = Y[b] - Y[a], d = Math.hypot(dx, dy) || 1e-6, f = (d - len) / d / 2;
        const ma = fixed(a) ? 0 : fixed(b) ? 2 : 1, mb = fixed(b) ? 0 : fixed(a) ? 2 : 1;
        X[a] += dx * f * ma; Y[a] += dy * f * ma; X[b] -= dx * f * mb; Y[b] -= dy * f * mb;
      }
    },
    draw(s, surface) {
      const { px, py } = s;
      const seg = (a, b) => {
        const x0 = px[a], y0 = py[a] / aspect, x1 = px[b], y1 = py[b] / aspect;
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.5));
        const ch = strokeChar(x1 - x0, y1 - y0, aspect);
        for (let q = 1; q < steps; q++) { // joints are drawn after the links
          const x = x0 + ((x1 - x0) * q) / steps, y = y0 + ((y1 - y0) * q) / steps;
          if (style === 'lines') surface.put(x, y, ch); else surface.splat(x, y, 0.5);
        }
      };
      // Down links first, so the across links (the weave you read) draw over them.
      for (let k = 0; k < N - nx; k++) seg(k, k + nx);
      for (let k = 0; k < N; k++) if (k % nx < nx - 1) seg(k, k + 1);
      if (style === 'lines') for (let k = 0; k < N; k++) surface.put(px[k], py[k] / aspect, k === s.hold ? '@' : pinned[k] ? 'o' : '+');
    },
  };
}

const ARROWS = ['>', '\\', 'v', '/', '<', '\\', '^', '/'];

/**
 * A flock (boids): alignment, cohesion and separation between neighbours, plus a pull towards
 * (x, y) with strength `attract` (negative scatters). speed in cells per second.
 */
export function flockModel({ cols, rows, aspect = 2, count = 60, seed = 1 }) {
  const W = cols, H = rows * aspect;
  return {
    dt: 1000 / 60,
    init() {
      const s = { px: new Float32Array(count), py: new Float32Array(count), vx: new Float32Array(count), vy: new Float32Array(count) };
      for (let k = 0; k < count; k++) {
        s.px[k] = hash(k, seed, 1) * W; s.py[k] = hash(k, seed, 2) * H;
        const a = hash(k, seed, 3) * Math.PI * 2;
        s.vx[k] = Math.cos(a) * 5; s.vy[k] = Math.sin(a) * 5;
      }
      return s;
    },
    step(s, i, dt, P) {
      const { px, py, vx, vy } = s, sec = dt / 1000;
      const ax = P('x'), ay = P('y') * aspect, pull = P('attract'), max = Math.max(0.1, P('speed'));
      const R = 7, R2 = R * R, sep = 2.2;
      const nvx = vx.slice(), nvy = vy.slice();
      for (let k = 0; k < count; k++) {
        let cx = 0, cy = 0, avx = 0, avy = 0, sx = 0, sy = 0, m = 0;
        for (let o = 0; o < count; o++) {
          if (o === k) continue;
          const dx = px[o] - px[k], dy = py[o] - py[k], d2 = dx * dx + dy * dy;
          if (d2 > R2) continue;
          m++; cx += dx; cy += dy; avx += vx[o]; avy += vy[o];
          if (d2 < sep * sep) { const d = Math.sqrt(d2) || 0.01; sx -= dx / d / d; sy -= dy / d / d; }
        }
        let fx = 0, fy = 0;
        if (m) { fx += (cx / m) * 0.9 + (avx / m - vx[k]) * 0.6 + sx * 14; fy += (cy / m) * 0.9 + (avy / m - vy[k]) * 0.6 + sy * 14; }
        const tx = ax - px[k], ty = ay - py[k], td = Math.hypot(tx, ty) || 1;
        fx += (tx / td) * pull * max * 1.5; fy += (ty / td) * pull * max * 1.5;
        const margin = 3; // soft walls
        if (px[k] < margin) fx += max * 3; if (px[k] > W - margin) fx -= max * 3;
        if (py[k] < margin) fy += max * 3; if (py[k] > H - margin) fy -= max * 3;
        let nx = vx[k] + fx * sec * 3, ny = vy[k] + fy * sec * 3;
        const sp = Math.hypot(nx, ny);
        if (sp > max) { nx *= max / sp; ny *= max / sp; }
        nvx[k] = nx; nvy[k] = ny;
      }
      for (let k = 0; k < count; k++) { vx[k] = nvx[k]; vy[k] = nvy[k]; px[k] += vx[k] * sec; py[k] += vy[k] * sec; }
    },
    draw(s, surface) {
      const { px, py, vx, vy } = s;
      for (let k = 0; k < count; k++) {
        const y = py[k] / aspect, a = Math.atan2(vy[k], vx[k]);
        const sp = Math.hypot(vx[k], vy[k]) || 1;
        surface.splat(px[k] - (vx[k] / sp) * 1.2, y - (vy[k] / sp) * 1.2 / aspect, 0.35);
        surface.put(px[k], y, ARROWS[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8]);
      }
    },
  };
}

export const SIM_MODELS = { sand: sandModel, ripple: rippleModel, cloth: clothModel, flock: flockModel };
