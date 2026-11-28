// Shapes as signed distance fields (negative inside, positive outside, in cell widths),
// after anime.js's morphTo. Blending two fields makes the outline flow between any pair of
// shapes, with no need for matching points. Coordinates are centred, y up, size R.

export const sdf = {
  circle: (x, y, R) => Math.hypot(x, y) - R,

  box(x, y, R) {
    const b = R * 0.78, r = R * 0.18;
    const qx = Math.abs(x) - b + r, qy = Math.abs(y) - b + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  },

  // Inigo Quilez's 5-point star.
  star(x, y, R) {
    const rf = 0.5;
    const k1x = 0.809016994375, k1y = -0.587785252292, k2x = -k1x, k2y = k1y;
    x = Math.abs(x);
    let d = Math.max(k1x * x + k1y * y, 0); x -= 2 * d * k1x; y -= 2 * d * k1y;
    d = Math.max(k2x * x + k2y * y, 0); x -= 2 * d * k2x; y -= 2 * d * k2y;
    x = Math.abs(x);
    y -= R;
    const bax = rf * -k1y, bay = rf * k1x - 1;
    const h = Math.min(Math.max((x * bax + y * bay) / (bax * bax + bay * bay), 0), R);
    return Math.hypot(x - bax * h, y - bay * h) * Math.sign(y * bax - x * bay);
  },

  // Inigo Quilez's heart, scaled to radius R and centred.
  heart(x, y, R) {
    const S = R * 1.55;
    const px = Math.abs(x) / S, py = y / S + 0.52;
    let d;
    if (py + px > 1) d = Math.hypot(px - 0.25, py - 0.75) - Math.SQRT2 / 4;
    else {
      const m = 0.5 * Math.max(px + py, 0);
      d = Math.sqrt(Math.min(px ** 2 + (py - 1) ** 2, (px - m) ** 2 + (py - m) ** 2)) * Math.sign(px - py);
    }
    return d * S;
  },

  square: (x, y, R) => sdf.box(x, y, R),

  ring: (x, y, R) => Math.abs(Math.hypot(x, y) - R * 0.75) - R * 0.25,

  // Inigo Quilez's equilateral triangle, pointing up.
  triangle(x, y, R) {
    const k = Math.sqrt(3), r = R * 0.95;
    x = Math.abs(x) - r; y = y + r / k;
    if (x + k * y > 0) [x, y] = [(x - k * y) / 2, (-k * x - y) / 2];
    x -= Math.min(Math.max(x, -2 * r), 0);
    return -Math.hypot(x, y) * Math.sign(y);
  },
};

/** Blend two distance fields: f = 0 is a, f = 1 is b. */
export const morph = (a, b, f) => (x, y, R) => a(x, y, R) * (1 - f) + b(x, y, R) * f;

/**
 * Default look: a soft one-cell outline with ink that deepens toward the middle, so the shape
 * reads as a filled, shaded blob. Returns 0..1 ink for distance d at size R.
 */
export function shade(d, R) {
  if (d > 1) return 0;
  const edge = Math.min(1, (1 - d) / 2);
  const depth = Math.min(1, -d / (R * 0.55));
  return edge * (d > -1.2 ? 1 : 0.25 + 0.75 * depth);
}

/**
 * createShape: an animatable shape. Animate x, y (cells), size (cell widths), rotate (degrees),
 * scale, opacity, and `morph`: a position in `shapes`, so 0 -> 1 morphs shapes[0] into shapes[1],
 * 1.5 is halfway between shapes[1] and shapes[2], and it wraps around.
 */
export function createShape({ shapes = ['circle'], x = 0, y = 0, size = 8, fill = shade } = {}) {
  const fns = shapes.map((s) => (typeof s === 'function' ? s : sdf[s]));
  if (fns.some((f) => !f)) throw new Error(`unknown shape in [${shapes}]`);
  return {
    shapes, x, y, size, rotate: 0, scale: 1, opacity: 1, morph: 0,
    /** The current shape's name (the nearest one when between two). */
    get name() { const n = shapes.length; const s = shapes[((Math.round(this.morph) % n) + n) % n]; return typeof s === 'string' ? s : 'custom'; },
    /** Distance from a point (aspect-corrected u, v) to the outline. */
    distance(u, v, aspect) {
      const n = fns.length, m = ((this.morph % n) + n) % n, k = Math.floor(m), f = m - k;
      const rot = (-this.rotate * Math.PI) / 180, c = Math.cos(rot), sn = Math.sin(rot);
      const dx = u - this.x, dy = v - this.y * aspect;
      const px = dx * c - dy * sn, py = -(dx * sn + dy * c); // y up
      const R = this.size * this.scale;
      return morph(fns[k], fns[(k + 1) % n], f)(px, py, R);
    },
    draw(s) {
      if (this.opacity <= 0) return;
      const R = this.size * this.scale, reach = R * 1.6 + 2, a = s.aspect;
      s.field((u, v) => {
        if (Math.abs(u - this.x) > reach || Math.abs(v - this.y * a) > reach) return 0;
        return fill(this.distance(u, v, a), R) * this.opacity;
      });
    },
  };
}
