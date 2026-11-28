// Paths, after anime.js's SVG helpers: createDrawable (a stroke drawn on and erased by animating
// where its visible part starts and ends) and createMotionPath (something riding along a path).
// Positions are in cells. Lengths are measured in aspect-corrected units, so "halfway along"
// means halfway as you see it, even though cells are taller than wide.

/** A stroke character for a direction, in screen terms (cells are `aspect` times taller than wide). */
export function strokeChar(dx, dy, aspect = 2) {
  let a = Math.atan2(dy * aspect, dx);
  if (a < 0) a += Math.PI;
  return ['-', '\\', '|', '/'][Math.round(a / (Math.PI / 4)) % 4];
}

export class Path {
  /**
   * @param {(t: number) => [x, y] | [number, number][]} src  parametric fn on 0..1, or a list of points
   * @param {object} o  samples (for a fn), aspect, closed (wrap t past 1 back to 0)
   */
  constructor(src, { samples = 600, aspect = 2, closed } = {}) {
    const raw = typeof src === 'function'
      ? Array.from({ length: samples + 1 }, (_, k) => src(k / samples))
      : src.map((p) => (Array.isArray(p) ? p : [p.x, p.y]));
    this.aspect = aspect;
    this.points = [];
    let len = 0;
    for (const [x, y] of raw) {
      const p = this.points[this.points.length - 1];
      if (p) len += Math.hypot(x - p.x, (y - p.y) * aspect);
      this.points.push({ x, y, len });
    }
    this.length = len;
    for (const p of this.points) p.t = len ? p.len / len : 0;
    const a = raw[0], b = raw[raw.length - 1];
    this.closed = closed ?? (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6);
  }

  /** Point at fraction t of the length: { x, y, dx, dy, angle (degrees, screen space) }. */
  at(t) {
    const pts = this.points;
    t = this.closed ? ((t % 1) + 1) % 1 : Math.min(1, Math.max(0, t));
    let lo = 0, hi = pts.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid].t < t) lo = mid; else hi = mid; }
    const a = pts[lo], b = pts[hi], f = (t - a.t) / (b.t - a.t || 1);
    const dx = b.x - a.x, dy = b.y - a.y;
    return { x: a.x + dx * f, y: a.y + dy * f, dx, dy, angle: (Math.atan2(dy * this.aspect, dx) * 180) / Math.PI };
  }
}

export const createPath = (src, opts) => new Path(src, opts);

/** Common shapes, in cells. Radii are in cell widths; heights are divided by aspect to look round. */
export const paths = {
  circle: (cx, cy, r, aspect = 2, start = -90) => createPath((t) => {
    const a = ((start / 180) + 2 * t) * Math.PI;
    return [cx + Math.cos(a) * r, cy + (Math.sin(a) * r) / aspect];
  }, { aspect, samples: Math.max(60, Math.round(r * 12)) }),
  lissajous: (cx, cy, rx, ry, a = 3, b = 2, phase = Math.PI / 4, aspect = 2) => createPath((t) => {
    const u = t * Math.PI * 2;
    return [cx + Math.sin(a * u) * rx, cy + (Math.sin(b * u + phase) * ry) / aspect];
  }, { aspect, samples: 1600 }),
  polygon: (points, aspect = 2) => createPath([...points, points[0]], { aspect }),
};

/**
 * createDrawable: animate `start` and `end` (0..1) to draw a stroke on or off.
 * draw(surface) picks each character from the path's direction, with a pen tip while drawing.
 */
export function createDrawable(path, { pen = '*', tail = '.', char } = {}) {
  return {
    path, start: 0, end: 0,
    draw(s) {
      if (this.end - this.start <= 0.0005) return;
      const step = 1 / Math.max(1, path.length * 1.5); // dense enough to hit every cell
      for (let t = this.start; t <= this.end; t += step) {
        const p = path.at(t);
        s.put(p.x, p.y, char ?? strokeChar(p.dx, p.dy, path.aspect));
      }
      if (pen && this.end < 1) { const h = path.at(this.end); s.put(h.x, h.y, pen); }
      if (tail && this.start > 0 && this.start < 1) { const h = path.at(this.start); s.put(h.x, h.y, tail); }
    },
  };
}

/**
 * createMotionPath: animate `progress` (0..1, or past 1 to keep lapping a closed path) and read
 * x, y and angle. trail() leaves fading ink behind, sampled along the path.
 */
export function createMotionPath(path) {
  return {
    path, progress: 0,
    get x() { return path.at(this.progress).x; },
    get y() { return path.at(this.progress).y; },
    get angle() { return path.at(this.progress).angle; },
    trail(s, { length = 0.1, steps = 40, ink = 1, falloff = 0.93 } = {}) {
      for (let k = steps; k >= 0; k--) {
        const p = path.at(this.progress - (k * length) / steps);
        s.splat(p.x, p.y, ink * Math.pow(falloff, k));
      }
    },
  };
}
