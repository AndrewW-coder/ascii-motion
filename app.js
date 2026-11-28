// The stage: owns the clock, the scrubber and the demo list. Demos only build a timeline and draw.
import DEMOS from './demos/index.js';
import { Surface } from './lib/surface.js';
import { toHTML, toText, toAnimatedSVG, record } from './lib/render.js';
import { exportGIF, exportWebM, download } from './lib/export.js';

const $ = (id) => document.getElementById(id);
const stage = $('stage'), scrub = $('scrub'), playBtn = $('play');

let demo, inst, surface, tl, size;
let speed = 1, dragging = false, last = performance.now();

// ---- layout -------------------------------------------------------------------------------
function measure() {
  const probe = document.createElement('span');
  probe.textContent = 'M'.repeat(100);
  probe.style.visibility = 'hidden';
  stage.appendChild(probe);
  const cw = probe.getBoundingClientRect().width / 100;
  const ch = parseFloat(getComputedStyle(stage).lineHeight);
  probe.remove();
  const cs = getComputedStyle(stage);
  const w = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const h = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  return {
    cols: Math.max(40, Math.min(160, Math.floor(w / cw))),
    rows: Math.max(16, Math.min(60, Math.floor(h / ch))),
    aspect: ch / cw,
    cw, ch,
  };
}

// ---- demos --------------------------------------------------------------------------------
const list = $('list');
DEMOS.forEach((d, i) => {
  const a = document.createElement('a');
  a.href = `#${d.id}`;
  a.innerHTML = `<span>${String(i + 1).padStart(2, '0')}</span>${d.title}`;
  list.appendChild(a);
});

function load(id) {
  demo = DEMOS.find((d) => d.id === id) || DEMOS[0];
  for (const a of list.children) a.classList.toggle('on', a.getAttribute('href') === `#${demo.id}`);
  $('demoTitle').textContent = demo.title;
  $('blurb').textContent = demo.blurb;
  $('code').textContent = demo.code.trim();
  build();
}

function build() {
  size = measure();
  surface = new Surface(size.cols, size.rows, size.aspect);
  inst = demo.build(size);
  tl = inst.timeline;
  tl.playbackRate = speed;
  tl.restart();
  drawMarks();
}

// ---- timeline helpers -------------------------------------------------------------------
// The scrubber spans the whole timeline, or one visible cycle when it loops forever.
const span = () => (tl.duration === Infinity ? tl.cycle : tl.duration);
const posInSpan = () => (tl.duration === Infinity ? tl.currentTime % tl.cycle : tl.currentTime);

function drawMarks() {
  const marks = $('marks');
  marks.innerHTML = '';
  for (const [name, t] of Object.entries(tl.labels)) {
    const s = document.createElement('span');
    s.textContent = name;
    s.style.left = `${(100 * t) / span()}%`;
    marks.appendChild(s);
  }
}

function seekTo(ms) {
  if (tl.duration === Infinity) tl.currentTime = 0;
  tl.seek(Math.max(0, Math.min(ms, span())));
}

function paint() {
  surface.clear();
  inst.draw(surface, tl);
  // Coloured frames go through toHTML (spans); plain ones stay a fast textContent write.
  if (surface.colored) stage.innerHTML = toHTML(surface, inst.ramp ?? surface.ramp);
  else stage.textContent = surface.toString(inst.ramp);
}

// ---- loop -------------------------------------------------------------------------------
function frame(now) {
  const dt = Math.min(100, now - last);
  last = now;
  if (!dragging) tl.tick(dt);
  // Physics (springs, drags) runs on real time, scaled by the speed menu and frozen by pause.
  if (!dragging && !tl.paused) inst.tick?.(dt * speed, now);
  paint();
  if (!dragging) scrub.value = Math.round((1000 * posInSpan()) / span());
  playBtn.textContent = tl.paused ? '>' : '||';
  $('time').textContent = `${Math.round(posInSpan())} / ${Math.round(span())} ms`;
  requestAnimationFrame(frame);
}

// ---- input ------------------------------------------------------------------------------
const togglePlay = () => (tl.paused ? tl.play() : tl.pause());
playBtn.onclick = togglePlay;
$('restart').onclick = () => tl.restart();
scrub.addEventListener('input', () => { dragging = true; seekTo((scrub.value / 1000) * span()); });
scrub.addEventListener('change', () => { dragging = false; });
$('speed').onchange = (e) => { speed = +e.target.value; tl.playbackRate = speed; };

// Pointer position in fractional cells (cell centres sit at integer + 0.5).
function cellAt(e) {
  const r = stage.getBoundingClientRect(), cs = getComputedStyle(stage);
  return [(e.clientX - r.left - parseFloat(cs.paddingLeft)) / size.cw - 0.5,
          (e.clientY - r.top - parseFloat(cs.paddingTop)) / size.ch - 0.5];
}

stage.addEventListener('click', (e) => {
  if (!inst.onClick) return;
  const [x, y] = cellAt(e);
  if (inst.onClick(Math.round(x), Math.round(y))) build();
});

// Interactive demos get raw pointer events (with capture, so a drag can leave the stage).
stage.addEventListener('pointerdown', (e) => {
  if (!inst.onPointerDown) return;
  if (inst.onPointerDown(...cellAt(e), e.timeStamp)) { stage.setPointerCapture(e.pointerId); e.preventDefault(); }
});
stage.addEventListener('pointermove', (e) => {
  inst.onPointerMove?.(...cellAt(e), e.timeStamp, stage.hasPointerCapture(e.pointerId));
  stage.style.cursor = inst.cursor ?? '';
});
const up = (e) => { if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId); inst.onPointerUp?.(...cellAt(e), e.timeStamp); };
stage.addEventListener('wheel', (e) => {
  if (inst.onWheel?.(e.deltaY, ...cellAt(e))) e.preventDefault();
}, { passive: false });
stage.addEventListener('pointerup', up);
stage.addEventListener('pointercancel', up);

addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT') return;
  if (inst.onKey?.(e.key, e)) { e.preventDefault(); return; }
  const idx = DEMOS.indexOf(demo);
  if (e.key === ' ') { togglePlay(); e.preventDefault(); }
  else if (e.key === 'r') tl.restart();
  else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    tl.pause();
    seekTo(posInSpan() + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 500 : 50));
    e.preventDefault();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    location.hash = DEMOS[(idx + (e.key === 'ArrowDown' ? 1 : DEMOS.length - 1)) % DEMOS.length].id;
    e.preventDefault();
  }
});

// ---- export -------------------------------------------------------------------------------
// Records one cycle from a fresh build of the demo (so playback isn't disturbed), by seeking.
async function exportBlob(fmt, onProgress) {
  const fps = fmt === 'webm' ? 30 : 15;
  const fresh = demo.build(size), s = new Surface(size.cols, size.rows, size.aspect);
  const frames = record(fresh, s, { fps });
  if (fmt === 'gif') return exportGIF(frames, { fps, onProgress });
  if (fmt === 'webm') return exportWebM(frames, { fps, onProgress });
  if (fmt === 'svg') return new Blob([toAnimatedSVG(frames, { fps, cw: size.cw, ch: size.ch })], { type: 'image/svg+xml' });
  return new Blob([frames.map((f) => toText(f)).join('\n\f\n')], { type: 'text/plain' });
}

$('export').onclick = async () => {
  const btn = $('export'), fmt = $('exportFmt').value;
  btn.disabled = true;
  try {
    download(await exportBlob(fmt, (p) => { btn.textContent = `${Math.round(p * 100)}%`; }), `${demo.id}.${fmt}`);
  } catch (err) {
    console.error(err);
    alert(`export failed: ${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'export';
  }
};

addEventListener('hashchange', () => load(location.hash.slice(1)));
let resizeTimer;
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(build, 150); });

load(location.hash.slice(1));
requestAnimationFrame(frame);

// For poking at things from devtools.
window.motion = { get tl() { return tl; }, get surface() { return surface; }, get demo() { return demo; }, seekTo,
  /** Seek and return the frame as text, without waiting for the next animation frame. */
  frameAt(ms) { tl.pause(); seekTo(ms); paint(); return stage.textContent; },
  get inst() { return inst; }, exportBlob,
  /** Advance the demo's physics by ms in 16 ms steps and return the frame. */
  step(ms) { for (let t = 0; t < ms; t += 16) inst.tick?.(16, performance.now()); paint(); return stage.textContent; } };
