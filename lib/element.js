// <ascii-motion>: embed a scene in any page with one tag.
//
//   <script type="module" src="motion/lib/element.js"></script>
//   <ascii-motion src="scenes/intro.json" style="height: 400px"></ascii-motion>
//
//   <ascii-motion>                      (or the scene inline)
//     <script type="application/json">{ "nodes": [...], "timeline": [...] }</script>
//   </ascii-motion>
//
// Attributes: src, cols / rows (default: as many cells as fit the element), paused, speed,
// poster (ms: the still shown when the reader prefers reduced motion, default the middle; also where a\r
// paused element starts).
// Click toggles play / pause. It stops drawing while scrolled out of view.
// drive="scroll": the page's scroll position is the playhead instead of the clock. Progress runs
// from 0 when the top of the scroll target (scroll-target="#id", default: the parent) reaches the
// top of the viewport to 1 when its bottom reaches the bottom, so put the element in a tall
// section with position: sticky.
// Properties and methods: scene, timeline, inputs, set(inputs), play(), pause(), seek(ms), load(spec).
// Style it with CSS: font, color, background on the element, or ::part(screen).
import { loadScene, collectIncludes } from './scene.js';
import { Surface } from './surface.js';
import { toHTML } from './render.js';

const CSS = `
:host { display: block; position: relative; overflow: hidden; font: 14px/1.1 ui-monospace, 'Cascadia Mono', Menlo, Consolas, monospace; cursor: pointer; }
pre { margin: 0; font: inherit; color: inherit; white-space: pre; user-select: none; }
.err { color: #ff7a59; white-space: pre-wrap; }`;

export class AsciiMotion extends HTMLElement {
  static observedAttributes = ['src', 'cols', 'rows', 'speed', 'drive'];

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style><pre part="screen" aria-hidden="true"></pre>`;
    this.screen = root.querySelector('pre');
    this.spec = null;
    this.scene = null;
    this.visible = true;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.addEventListener('click', () => {
      if (!this.scrollDriven) this.timeline?.paused ? this.play() : this.pause();
    });
    this.onScroll = () => {
      if (this.scrollRaf) return;
      this.scrollRaf = requestAnimationFrame(() => { this.scrollRaf = 0; this.follow(); });
    };
  }

  get scrollDriven() { return this.getAttribute('drive') === 'scroll'; }

  /** Scroll progress through the scroll target, 0..1. */
  get progress() {
    const sel = this.getAttribute('scroll-target');
    const el = (sel && document.querySelector(sel)) || this.parentElement || document.documentElement;
    const r = el.getBoundingClientRect(), span = r.height - innerHeight;
    return span > 0 ? Math.min(1, Math.max(0, -r.top / span)) : r.top < 0 ? 1 : 0;
  }

  /** Seek to the scroll position (drive="scroll"). */
  follow() {
    if (!this.scene || !this.scrollDriven) return;
    const tl = this.timeline;
    tl.seek(this.progress * (Number.isFinite(tl.duration) ? tl.duration : tl.iterationDuration));
    this.paint();
  }

  /** Set some inputs and redraw (playing scenes pick them up on the next frame anyway). */
  set(values) {
    Object.assign(this.inputs, values);
    if (this.scene && (this.timeline.paused || !this.visible)) this.paint();
  }

  get timeline() { return this.scene?.timeline; }
  /** The scene's live inputs (its "inputs"): set values here and bound properties follow. */
  get inputs() { return this.scene?.inputs ?? {}; }

  connectedCallback() {
    this.resizeObs = new ResizeObserver(() => this.rebuild());
    this.resizeObs.observe(this);
    this.viewObs = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; if (this.visible) this.loop(); });
    this.viewObs.observe(this);
    addEventListener('scroll', this.onScroll, { passive: true });
    addEventListener('resize', this.onScroll);
    if (!this.spec) this.loadSource();
  }

  disconnectedCallback() {
    this.resizeObs?.disconnect();
    this.viewObs?.disconnect();
    removeEventListener('scroll', this.onScroll);
    removeEventListener('resize', this.onScroll);
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  attributeChangedCallback(name, old, val) {
    if (!this.isConnected || old === val) return;
    if (name === 'src') this.loadSource();
    else if (name === 'speed' && this.timeline) this.timeline.playbackRate = Number(val) || 1;
    else if (name === 'drive') this.rebuild(true);
    else this.rebuild();
  }

  async loadSource() {
    try {
      const src = this.getAttribute('src');
      const inline = this.querySelector('script[type="application/json"]');
      const get = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); });
      const base = new URL(src ?? '.', document.baseURI);
      const spec = src ? await get(base) : inline ? JSON.parse(inline.textContent) : null;
      if (!spec) return;
      // Clips that name scene files load them relative to the scene (or the page, inline).
      this.includes = await collectIncludes(spec, (name) => get(new URL(name, base)));
      this.load(spec);
    } catch (err) { this.fail(err); }
  }

  /** Load a scene spec (object or JSON string), with the scenes its clips include by name. */
  load(spec, includes = this.includes) {
    this.includes = includes;
    this.spec = typeof spec === 'string' ? JSON.parse(spec) : spec;
    this.rebuild(true);
  }

  /** Cells that fit the element, from the measured size of one character. */
  measure() {
    const probe = document.createElement('span');
    probe.textContent = 'M'.repeat(50);
    this.screen.appendChild(probe);
    const r = probe.getBoundingClientRect();
    probe.remove();
    const cw = r.width / 50 || 8, ch = parseFloat(getComputedStyle(this.screen).lineHeight) || r.height || 16;
    const attr = (k) => Number(this.getAttribute(k)) || 0;
    return {
      cols: attr('cols') || Math.max(10, Math.floor(this.clientWidth / cw)),
      rows: attr('rows') || Math.max(4, Math.floor((this.clientHeight || ch * 24) / ch)),
      aspect: ch / cw,
    };
  }

  rebuild(fresh = false) {
    if (!this.spec || !this.isConnected) return;
    try {
      const size = this.measure();
      if (!fresh && this.scene && size.cols === this.surface.cols && size.rows === this.surface.rows) return;
      const paused = this.timeline?.paused ?? this.hasAttribute('paused');
      const t = !fresh ? this.timeline?.currentTime ?? 0 : paused ? Number(this.getAttribute('poster')) || 0 : 0;
      const inputs = fresh ? null : this.scene?.inputs;
      this.scene = loadScene(this.spec, size, { includes: this.includes ?? {} });
      if (inputs) Object.assign(this.scene.inputs, inputs); // a resize keeps the live input values
      this.surface = new Surface(size.cols, size.rows, size.aspect);
      this.timeline.playbackRate = Number(this.getAttribute('speed')) || 1;
      this.timeline.seek(t);
      if (this.scrollDriven) {
        this.timeline.pause(); // the scroll position is the clock (reduced motion too: scrolling is the reader's own)
        this.follow();
      } else if (this.reduced) {
        const poster = this.getAttribute('poster');
        const span = Number.isFinite(this.timeline.duration) ? this.timeline.duration : this.timeline.cycle;
        this.timeline.seek(poster === null ? span / 2 : Number(poster));
        this.timeline.pause();
      } else if (paused) this.timeline.pause(); else this.timeline.play();
      this.paint();
      this.loop();
      this.dispatchEvent(new CustomEvent('load', { detail: { scene: this.scene } }));
    } catch (err) { this.fail(err); }
  }

  paint() {
    this.surface.clear();
    this.scene.draw(this.surface);
    this.screen.innerHTML = toHTML(this.surface, this.scene.ramp ?? this.surface.ramp);
  }

  loop() {
    if (this.raf || !this.scene || this.scrollDriven) return;
    let last = performance.now();
    const frame = (now) => {
      this.raf = 0;
      if (!this.visible || !this.isConnected) return; // resumes from the IntersectionObserver
      const dt = Math.min(100, now - last);
      last = now;
      if (!this.timeline.paused) { this.timeline.tick(dt); this.paint(); }
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  play() { this.timeline?.play(); this.loop(); }
  pause() { this.timeline?.pause(); }
  seek(ms) { if (!this.scene) return; this.timeline.seek(ms); this.paint(); }

  fail(err) {
    console.error(err);
    this.screen.innerHTML = '';
    const p = document.createElement('div');
    p.className = 'err';
    p.textContent = `ascii-motion: ${err.message}`;
    this.screen.appendChild(p);
  }
}

if (!customElements.get('ascii-motion')) customElements.define('ascii-motion', AsciiMotion);
