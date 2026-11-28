// 3D on the character grid: shapes as clouds of points with normals, a rotation you can grab and
// fling (createOrbit), and a renderer that projects the points with perspective, keeps the nearest
// one per cell (a z-buffer) and turns its lighting into ink.
//
// Every shape is sampled on the same (u, v) grid: u runs along a closed centre curve and v around
// a tube on it. So point k of one shape matches point k of every other, and morphing is a weighted
// blend of positions and normals (blendShapes).

const TAU = Math.PI * 2;

// ---- 3x3 rotation matrices (row-major arrays of 9) ------------------------------------------
export const identity = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const rotX = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
export const rotY = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
export const rotZ = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
export function mul(a, b) {
  const m = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return m;
}
/** Re-orthonormalise (Gram-Schmidt on the rows), so many small turns don't skew the matrix. */
export function orthonormal(m) {
  const n = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  const a = n(m[0], m[1], m[2]);
  let d = a[0] * m[3] + a[1] * m[4] + a[2] * m[5];
  const b = n(m[3] - d * a[0], m[4] - d * a[1], m[5] - d * a[2]);
  const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return [...a, ...b, ...c];
}
/**
 * Turn a rotation by a drag on screen: dx turns about the screen's vertical axis, dy about its
 * horizontal one (radians), so the front of the object follows the pointer.
 */
export const turn = (m, dx, dy) => orthonormal(mul(rotX(-dy), mul(rotY(-dx), m)));

// ---- shapes ---------------------------------------------------------------------------------
// Each one returns { pos, nrm } (Float32Array, 3 per point) for nu x nv samples, roughly in a
// unit sphere.

// A tube of radius r around a closed curve c(u), with a frame that doesn't twist along it.
function tube(curve, r, nu, nv) {
  const pos = new Float32Array(nu * nv * 3), nrm = new Float32Array(nu * nv * 3);
  const C = Array.from({ length: nu }, (_, i) => curve((i / nu) * TAU));
  let N = null;
  for (let i = 0; i < nu; i++) {
    const a = C[(i + nu - 1) % nu], b = C[(i + 1) % nu];
    let T = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const tl = Math.hypot(...T) || 1; T = T.map((x) => x / tl);
    // Parallel transport: carry the last normal along, minus its part along the new tangent.
    if (!N) N = Math.abs(T[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const d = N[0] * T[0] + N[1] * T[1] + N[2] * T[2];
    N = [N[0] - d * T[0], N[1] - d * T[1], N[2] - d * T[2]];
    const nl = Math.hypot(...N) || 1; N = N.map((x) => x / nl);
    const B = [T[1] * N[2] - T[2] * N[1], T[2] * N[0] - T[0] * N[2], T[0] * N[1] - T[1] * N[0]];
    for (let j = 0; j < nv; j++) {
      const v = (j / nv) * TAU, cv = Math.cos(v), sv = Math.sin(v), k = (i * nv + j) * 3;
      for (let e = 0; e < 3; e++) {
        const n = cv * N[e] + sv * B[e];
        nrm[k + e] = n;
        pos[k + e] = C[i][e] + r * n;
      }
    }
  }
  return { pos, nrm };
}

// A torus is a tube around a circle; with a circle of radius 0 the tube is a sphere (covered
// twice), so the torus and the sphere morph into each other without tearing.
function ring(R, r, nu, nv) {
  const pos = new Float32Array(nu * nv * 3), nrm = new Float32Array(nu * nv * 3);
  for (let i = 0; i < nu; i++) {
    const u = (i / nu) * TAU, cu = Math.cos(u), su = Math.sin(u);
    for (let j = 0; j < nv; j++) {
      const v = (j / nv) * TAU, cv = Math.cos(v), sv = Math.sin(v), k = (i * nv + j) * 3;
      const n = [cv * cu, cv * su, sv];
      for (let e = 0; e < 3; e++) { nrm[k + e] = n[e]; pos[k + e] = (e < 2 ? R * (e ? su : cu) : 0) + r * n[e]; }
    }
  }
  return { pos, nrm };
}

export const SHAPES = {
  torus: (nu, nv) => ring(0.68, 0.32, nu, nv),
  sphere: (nu, nv) => ring(0, 0.9, nu, nv),
  // The sphere's points pushed out onto a cube; each takes the normal of the face it lands on.
  cube(nu, nv) {
    const s = ring(0, 1, nu, nv), h = 0.68;
    for (let k = 0; k < s.pos.length; k += 3) {
      const d = [s.pos[k], s.pos[k + 1], s.pos[k + 2]], ad = d.map(Math.abs);
      const ax = ad[0] >= ad[1] && ad[0] >= ad[2] ? 0 : ad[1] >= ad[2] ? 1 : 2, m = ad[ax] || 1;
      for (let e = 0; e < 3; e++) { s.pos[k + e] = (d[e] / m) * h; s.nrm[k + e] = e === ax ? Math.sign(d[e]) : 0; }
    }
    return s;
  },
  // A trefoil knot.
  knot: (nu, nv) => tube((u) => [0.3 * (Math.sin(u) + 2 * Math.sin(2 * u)), 0.3 * (Math.cos(u) - 2 * Math.cos(2 * u)), -0.3 * Math.sin(3 * u)], 0.16, nu, nv),
};
export const SHAPE_NAMES = Object.keys(SHAPES);

/** Sample shapes by name on one shared grid, ready to blend. */
export const sampleShapes = (names = SHAPE_NAMES, nu = 360, nv = 90) => names.map((n) => SHAPES[n](nu, nv));

/** Weighted blend of shapes sampled on the same grid (weights should sum to 1). */
export function blendShapes(shapes, weights, out = null) {
  const len = shapes[0].pos.length;
  out ??= { pos: new Float32Array(len), nrm: new Float32Array(len) };
  out.pos.fill(0); out.nrm.fill(0);
  shapes.forEach((s, i) => {
    const w = weights[i];
    if (!w) return;
    for (let k = 0; k < len; k++) { out.pos[k] += w * s.pos[k]; out.nrm[k] += w * s.nrm[k]; }
  });
  return out;
}

// ---- rendering ------------------------------------------------------------------------------
/**
 * Draw a point cloud into a surface. Camera space: x right, y up, z away from the viewer; the
 * camera sits at z = -distance. `scale` is cells per unit at z = 0; `light` points from the
 * object towards the light (camera space). Only the top `rows` rows are drawn; `fill` passes close
 * the gaps between points seen close up. Returns { depth, lum } per cell (lum -1 = empty).
 */
export function renderPoints(surface, { pos, nrm }, {
  rot = identity(), cx = surface.cols / 2, cy = surface.rows / 2, scale = 10, distance = 4,
  light = [-0.5, 0.6, -0.6], ambient = 0.1, diffuse = 0.75, shine = 0.55, power = 24, buffers = null,
  rows = surface.rows, fill = 2,
} = {}) {
  const { cols, aspect } = surface, n = cols * surface.rows;
  const depth = buffers?.depth ?? new Float32Array(n), lum = buffers?.lum ?? new Float32Array(n);
  depth.fill(Infinity); lum.fill(-1);
  const ll = Math.hypot(...light) || 1, L = light.map((x) => x / ll);
  // Blinn half vector between the light and the viewer (who looks along +z, so V = (0, 0, -1)).
  let H = [L[0], L[1], L[2] - 1]; const hl = Math.hypot(...H) || 1; H = H.map((x) => x / hl);
  const m = rot;
  for (let k = 0; k < pos.length; k += 3) {
    const px = pos[k], py = pos[k + 1], pz = pos[k + 2];
    const z = m[6] * px + m[7] * py + m[8] * pz + distance;
    if (z <= 0.05) continue;
    const x = m[0] * px + m[1] * py + m[2] * pz, y = m[3] * px + m[4] * py + m[5] * pz;
    const p = distance / z, sx = Math.round(cx + x * scale * p), sy = Math.round(cy - (y * scale * p) / aspect);
    if (sx < 0 || sy < 0 || sx >= cols || sy >= rows) continue;
    const i = sy * cols + sx;
    if (z >= depth[i]) continue;
    let nx = m[0] * nrm[k] + m[1] * nrm[k + 1] + m[2] * nrm[k + 2];
    let ny = m[3] * nrm[k] + m[4] * nrm[k + 1] + m[5] * nrm[k + 2];
    let nz = m[6] * nrm[k] + m[7] * nrm[k + 1] + m[8] * nrm[k + 2];
    const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    // Seen from behind (a blend can leave a few normals pointing away): light the side we see.
    if (nz > 0.2) { nx = -nx; ny = -ny; nz = -nz; }
    const d = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
    const s = d > 0 ? Math.max(0, nx * H[0] + ny * H[1] + nz * H[2]) ** power : 0;
    depth[i] = z;
    lum[i] = Math.min(1, ambient + diffuse * d + shine * s);
  }
  // Close up, neighbouring points land more than a cell apart and leave holes, through which the
  // far side can show. Fill a cell that is empty or much deeper than two opposite neighbours at
  // about the same depth (so real gaps, like the hole of a torus, stay open).
  for (let pass = 0; pass < fill; pass++) {
    const d0 = depth.slice(), l0 = lum.slice();
    for (let y = 1; y < rows - 1; y++) for (let x = 1; x < cols - 1; x++) {
      const i = y * cols + x;
      for (const o of [1, cols, cols + 1, cols - 1]) {
        const a = i - o, b = i + o;
        if (l0[a] < 0 || l0[b] < 0 || Math.abs(d0[a] - d0[b]) > 0.25) continue;
        // Empty, or showing something far behind its neighbours (the back seen through a gap).
        if (l0[i] >= 0 && d0[i] < Math.max(d0[a], d0[b]) + 0.3) continue;
        depth[i] = Math.min(d0[a], d0[b]); lum[i] = (l0[a] + l0[b]) / 2;
        break;
      }
    }
  }
  for (let i = 0; i < n; i++) if (lum[i] >= 0) { const v = Math.max(0.12, lum[i]); if (v > surface.ink[i]) surface.ink[i] = v; }
  return { depth, lum };
}

// ---- interaction ----------------------------------------------------------------------------
/**
 * A rotation you can grab, drag and fling. While held it follows the pointer; let go and it keeps
 * spinning, slowing down (friction, ms) to a gentle idle spin (radians per ms about the vertical).
 * Pointer coordinates are in cells; `aspect` makes a vertical drag turn as much as a horizontal one.
 */
export function createOrbit({ rot = identity(), sensitivity = 0.045, friction = 1400, idle = 0.0004, aspect = 2 } = {}) {
  let last = null, still = 0;
  return {
    rot, vx: idle, vy: 0, held: false, idle,
    grab(x, y, t) { this.held = true; last = { x, y, t }; this.vx = 0; this.vy = 0; still = 0; },
    move(x, y, t) {
      if (!this.held) return;
      const dx = (x - last.x) * sensitivity, dy = (y - last.y) * aspect * sensitivity, dt = Math.max(1, t - last.t);
      this.rot = turn(this.rot, dx, dy);
      // Smoothed angular velocity, so one jittery event doesn't decide the throw.
      this.vx = 0.5 * this.vx + 0.5 * (dx / dt);
      this.vy = 0.5 * this.vy + 0.5 * (dy / dt);
      last = { x, y, t }; still = 0;
    },
    release() { this.held = false; },
    tick(dt) {
      if (this.held) {
        // Move events stop when the hand does: let the measured speed fade instead of sticking.
        still += dt;
        if (still > 40) { const k = Math.exp(-dt / 40); this.vx *= k; this.vy *= k; }
        return this.rot;
      }
      this.rot = turn(this.rot, this.vx * dt, this.vy * dt);
      const k = Math.exp(-dt / friction);
      this.vx = this.idle + (this.vx - this.idle) * k;
      this.vy *= k;
      return this.rot;
    },
  };
}
