// createAnimatable: properties that chase a moving target with a spring instead of a timed tween.
// Setting a new value never restarts from rest: the spring starts from where the property is now,
// with the velocity it has now, so rapid retargets (a cursor, a drag) stay smooth.
import { springParams, springState } from './ease.js';

class SpringProp {
  constructor(value, opts) {
    this.p = springParams(opts);
    this.to = value;
    this.x0 = 0; // displacement from `to` when the current spring started
    this.v0 = 0;
    this.t = 0; // seconds since the current spring started
  }
  get state() { const [x, v] = springState(this.x0, this.v0, this.t, this.p); return [this.to + x, v]; }
  get value() { return this.state[0]; }
  get velocity() { return this.state[1]; }
  get settled() { const [x, v] = springState(this.x0, this.v0, this.t, this.p); return Math.abs(x) < 0.02 && Math.abs(v) < 0.2; }
  /** Aim at `to`. Keeps the current position; velocity defaults to the current one. */
  retarget(to, velocity) {
    const [cur, vel] = this.state;
    this.to = to;
    this.x0 = cur - to;
    this.v0 = velocity ?? vel;
    this.t = 0;
  }
  /** Teleport with no spring (and the given velocity, used while a finger holds the value). */
  jump(value, velocity = 0) { this.to = value; this.x0 = 0; this.v0 = velocity; this.t = 0; }
  configure(opts) { this.retarget(this.to); this.p = springParams(opts); }
}

export class Animatable {
  /**
   * @param {object} target  plain object whose properties get written on tick()
   * @param {object} props   { x: { bounce, duration }, y: { ... } } (or a shared spring via `spring`)
   */
  constructor(target, props, { onUpdate } = {}) {
    this.target = target;
    this.onUpdate = onUpdate;
    this.props = {};
    for (const [k, opts] of Object.entries(props)) this.props[k] = new SpringProp(target[k] ?? 0, opts ?? {});
  }
  /** Read the live value, or aim the spring at a new one: a.to('x', 10). */
  to(prop, value, velocity) { this.props[prop].retarget(value, velocity); return this; }
  jump(prop, value, velocity) { this.props[prop].jump(value, velocity); this.target[prop] = value; return this; }
  get(prop) { return this.props[prop].value; }
  velocity(prop) { return this.props[prop].velocity; }
  get settled() { return Object.values(this.props).every((p) => p.settled); }
  configure(opts) { for (const p of Object.values(this.props)) p.configure(opts); return this; }
  /** Advance every spring by dt milliseconds and write the values to the target. */
  tick(dt) {
    for (const [k, p] of Object.entries(this.props)) { p.t += dt / 1000; this.target[k] = p.value; }
    this.onUpdate?.(this);
    return this;
  }
}

export const createAnimatable = (target, props, opts) => new Animatable(target, props, opts);
