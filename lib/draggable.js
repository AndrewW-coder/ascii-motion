// createDraggable without the DOM: feed it pointer positions (in cells) and it moves a target,
// rubber-bands past the container edge, measures the throw velocity, and on release hands the
// target to a spring that starts with that velocity and settles on the chosen snap point.
import { Animatable } from './animatable.js';

const rubber = (c, lo, hi, R) => {
  if (c < lo) { const e = lo - c; return lo - (R * e) / (e + R); }
  if (c > hi) { const e = c - hi; return hi + (R * e) / (e + R); }
  return c;
};

export class Draggable {
  /**
   * @param {object} target  { x, y } in cells
   * @param {object} o
   *   container      [x0, y0, x1, y1] bounds for the target (cells)
   *   snap           [{ x, y }, ...] or fn({ x, y }) -> { x, y }: where a throw comes to rest
   *   releaseSpring  { bounce, duration } spring used after release
   *   velocityMultiplier  how far a throw carries before snapping (1 = projects 0.25 s ahead)
   *   aspect         cell height / width, so "nearest" snap point is judged by real distance
   *   rubber         how far (cells) the target can be pulled past the container edge
   */
  constructor(target, o = {}) {
    this.target = target;
    this.o = { releaseSpring: { bounce: 0.5, duration: 600 }, velocityMultiplier: 1, aspect: 2, rubber: 4, ...o };
    this.anim = new Animatable(target, { x: this.o.releaseSpring, y: this.o.releaseSpring });
    this.dragging = false;
    this.settled = true;
    this.velocity = { x: 0, y: 0 };
    this.destination = { x: target.x, y: target.y };
    this.releasedAt = -Infinity;
    this.samples = [];
  }

  setSpring(spring) { this.o.releaseSpring = spring; this.anim.configure(spring); }

  /** Start a drag. The grab offset is kept, so the target doesn't jump to the pointer. */
  grab(px, py, now) {
    const t = this.target;
    this.dragging = true;
    this.settled = false;
    this.offset = { x: t.x - px, y: t.y - py };
    this.samples = [{ t: now, x: t.x, y: t.y }];
    this.velocity = { x: 0, y: 0 };
    this.anim.jump('x', t.x).jump('y', t.y);
    this.o.onGrab?.(this);
  }

  move(px, py, now) {
    if (!this.dragging) return;
    const [x0, y0, x1, y1] = this.o.container ?? [-Infinity, -Infinity, Infinity, Infinity];
    const R = this.o.rubber, x = rubber(px + this.offset.x, x0, x1, R), y = rubber(py + this.offset.y, y0, y1, R / 2);
    this.samples.push({ t: now, x, y });
    this.still = 0;
    while (this.samples.length > 2 && now - this.samples[0].t > 100) this.samples.shift();
    this.velocity = this.measure(now);
    this.anim.jump('x', x, this.velocity.x).jump('y', y, this.velocity.y);
    this.o.onDrag?.(this);
  }

  /** Velocity (cells/s) over the last ~100 ms. A pointer that stopped before release throws nothing. */
  measure(now) {
    const s = this.samples, a = s[0], b = s[s.length - 1];
    if (s.length < 2 || now - b.t > 60 || b.t - a.t < 8) return { x: 0, y: 0 };
    const dt = (b.t - a.t) / 1000;
    return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt };
  }

  release(now) {
    if (!this.dragging) return;
    this.dragging = false;
    const v = this.measure(now), t = this.target, k = 0.25 * this.o.velocityMultiplier;
    this.velocity = v;
    const projected = { x: t.x + v.x * k, y: t.y + v.y * k };
    let dest = projected;
    const { snap, container, aspect } = this.o;
    if (typeof snap === 'function') dest = snap(projected);
    else if (Array.isArray(snap) && snap.length) {
      let best = Infinity;
      snap.forEach((p, i) => {
        const d = (p.x - projected.x) ** 2 + ((p.y - projected.y) * aspect) ** 2;
        if (d < best) { best = d; dest = p; this.snapIndex = i; }
      });
    }
    if (container) {
      const [x0, y0, x1, y1] = container;
      dest = { x: Math.min(x1, Math.max(x0, dest.x)), y: Math.min(y1, Math.max(y0, dest.y)) };
    }
    this.projected = projected;
    this.destination = dest;
    this.releasedAt = now;
    this.anim.to('x', dest.x, v.x).to('y', dest.y, v.y);
    this.o.onRelease?.(this);
  }

  /** Move the resting point programmatically (keys, buttons): springs there from wherever it is. */
  animateTo(dest, now) {
    this.destination = dest;
    this.releasedAt = now;
    this.settled = false;
    this.anim.to('x', dest.x).to('y', dest.y);
  }

  tick(dt) {
    if (this.dragging) {
      // Move events stop when the pointer does, so the last measured velocity would stick (and a
      // ball stretched by it would stay stretched). Let it fade once the pointer has been still.
      this.still = (this.still ?? 0) + dt;
      if (this.still > 40) {
        const k = Math.exp(-dt / 40);
        this.velocity = { x: this.velocity.x * k, y: this.velocity.y * k };
        if (Math.hypot(this.velocity.x, this.velocity.y) < 0.5) this.velocity = { x: 0, y: 0 };
      }
      return;
    }
    this.anim.tick(dt);
    this.velocity = { x: this.anim.velocity('x'), y: this.anim.velocity('y') };
    if (!this.settled && this.anim.settled) { this.settled = true; this.o.onSettle?.(this); }
    if (this.settled) this.velocity = { x: 0, y: 0 };
  }
}

export const createDraggable = (target, opts) => new Draggable(target, opts);
