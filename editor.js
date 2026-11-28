// The scene editor. The spec (plain JSON) is the only source of truth: every edit makes a new
// spec through lib/scene-edit.js, pushes it on the undo stack, and the scene is rebuilt from it
// at the same point in time. If a spec doesn't load, the last scene that did stays on the stage
// and the error is shown, so nothing typed is ever thrown away.
import { loadScene as load, collectIncludes, formatScene, NODE_SCHEMA, NODE_TYPES, BLEND_MODES } from './lib/scene.js';
import * as E from './lib/scene-edit.js';
import { Surface } from './lib/surface.js';
import { EASE_NAMES } from './lib/ease.js';
import { toHTML, toText, toAnimatedSVG, record } from './lib/render.js';
import { exportGIF, exportWebM, download } from './lib/export.js';

// Scenes a clip names ("scene": "sand.json") are fetched from scenes/ and kept here, so the spec
// itself never changes. A rebuild that needs one that isn't here yet fetches it and rebuilds again.
const includes = {};
const loadScene = (s, sz) => load(s, sz, { includes });
let fetching = null;
function fetchIncludes(s) {
  if (fetching) return;
  fetching = collectIncludes(s, (n) => fetch(`scenes/${n}`).then((r) => { if (!r.ok) throw new Error(`scenes/${n}: ${r.status}`); return r.json(); }), includes)
    .catch((err) => console.warn(err)).then(() => { fetching = null; rebuild(); });
}
const missingIncludes = (s) => JSON.stringify(s).match(/"scene":"[^"]+"/g)?.some((m) => !(JSON.parse(`{${m}}`).scene in includes)); // a failed fetch stays null: loadScene reports it

const $ = (id) => document.getElementById(id);
const stage = $('stage'), scrub = $('scrub'), selBox = $('sel');
const STORE = 'ascii-motion-editor';
const BLANK = { name: 'untitled', loop: true, nodes: [], timeline: [] };
const STRING_KEYS = new Set(['id', 'text', 'glyph', 'pen', 'tail', 'char', 'font', 'align', 'label', 'name']);
const ENTRY_META = new Set(['target', 'at', 'set', 'label', 'wait', 'duration', 'delay', 'ease', 'loop', 'alternate']);

let spec, history, scene, surface, size;
let sel = null, selEntry = null, error = null;
let speed = 1, scrubbing = false, drag = null, dragN = 0;

// ---- values in form fields --------------------------------------------------------------------
// A field shows strings as typed and everything else as JSON. Typing reads back numbers, true /
// false, arrays and objects as JSON, anything else ('50%', '+=10', 'center') as a string.
const fmt = (v) => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v));
function parse(s, key) {
  if (s.trim() === '') return undefined;
  if (STRING_KEYS.has(key)) return s;
  try { return JSON.parse(s); } catch { return s; }
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---- stage size -------------------------------------------------------------------------------
function measure() {
  const probe = document.createElement('span');
  probe.textContent = 'M'.repeat(100);
  probe.style.visibility = 'hidden';
  stage.appendChild(probe);
  const cw = probe.getBoundingClientRect().width / 100 || 8.4;
  probe.remove();
  const cs = getComputedStyle(stage);
  const ch = parseFloat(cs.lineHeight) || 15.4;
  const padL = parseFloat(cs.paddingLeft), padT = parseFloat(cs.paddingTop);
  const w = stage.clientWidth - padL - parseFloat(cs.paddingRight);
  const h = stage.clientHeight - padT - parseFloat(cs.paddingBottom);
  return { cols: Math.max(30, Math.min(200, Math.floor(w / cw))), rows: Math.max(12, Math.min(80, Math.floor(h / ch))), aspect: ch / cw, cw, ch, padL, padT };
}

// ---- spec -> scene ------------------------------------------------------------------------------
const tl = () => scene?.timeline;
/** Length of one iteration: the editor's time axis (alternate / loops repeat it). */
const span = () => Math.max(1, tl()?.iterationDuration ?? 1);
/** Where in that iteration the timeline is now. */
const local = () => (tl() ? tl().mapTime(tl().currentTime)[0] : 0);

function rebuild() {
  if (missingIncludes(spec)) fetchIncludes(spec);
  const old = tl();
  try {
    const sc = loadScene(spec, size);
    sc.timeline.playbackRate = speed;
    if (old?.paused) sc.timeline.pause();
    sc.timeline.seek(old ? Math.min(local(), sc.timeline.iterationDuration) : 0);
    scene = sc;
    surface = new Surface(size.cols, size.rows, size.aspect);
    error = null;
  } catch (err) {
    error = err.message;
  }
  $('error').hidden = !error;
  $('error').textContent = error ? `${error}\n(the stage shows the last version that loaded)` : '';
  paint();
}

/** Every edit goes through here. `key` merges a run of edits (a drag, typing) into one undo step. */
function commit(next, { key = null, typing = null } = {}) {
  spec = next;
  history.push(spec, key);
  rebuild();
  render(typing);
  autosave();
}

let saveTimer;
function autosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem(STORE, JSON.stringify(spec)); } catch {} }, 300);
}

function open(next, note) {
  spec = structuredClone(next);
  history = history ? (history.push(spec), history) : new E.History(spec);
  sel = null; selEntry = null;
  if (scene) scene.timeline.seek(0);
  rebuild();
  render();
  autosave();
  if (note) flash(note);
}

function undo() { if (!history.canUndo) return; spec = history.undo(); fixSelection(); rebuild(); render(); autosave(); }
function redo() { if (!history.canRedo) return; spec = history.redo(); fixSelection(); rebuild(); render(); autosave(); }
function fixSelection() {
  if (sel && !E.nodeIds(spec).includes(sel)) sel = null;
  if (selEntry !== null && selEntry >= (spec.timeline ?? []).length) selEntry = null;
}

let flashTimer;
function flash(msg) {
  const s = $('status');
  s.textContent = msg;
  s.classList.add('flash');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { s.textContent = ''; s.classList.remove('flash'); }, 2600);
}

// ---- drawing --------------------------------------------------------------------------------------
function paint() {
  if (!scene) { stage.textContent = ''; return; }
  surface.clear();
  scene.draw(surface);
  stage.innerHTML = toHTML(surface, scene.ramp ?? surface.ramp);
  drawSelection();
  drawTime();
}

function drawSelection() {
  const b = sel && scene && E.nodeIds(spec).includes(sel) ? safe(() => scene.bounds(sel)) : null;
  if (!b) { selBox.style.display = 'none'; return; }
  const { cw, ch, padL, padT } = size;
  Object.assign(selBox.style, {
    display: 'block',
    left: `${padL + b.x0 * cw - 3}px`, top: `${padT + b.y0 * ch - 2}px`,
    width: `${(b.x1 - b.x0) * cw + 6}px`, height: `${(b.y1 - b.y0) * ch + 4}px`,
  });
  const node = safe(() => scene.byId(sel));
  selBox.classList.toggle('hiddenNode', !!node && !node.visible);
  selBox.innerHTML = `<span>${esc(sel)}${node && !node.visible ? ' (hidden)' : ''}</span>`;
}
const safe = (f) => { try { return f(); } catch { return null; } };

function drawTime() {
  const t = local(), T = span();
  if (!scrubbing) scrub.value = Math.round((1000 * t) / T);
  $('time').textContent = `${Math.round(t)} / ${Math.round(T)} ms`;
  $('play').textContent = tl()?.paused ? '>' : '||';
  const lane = $('rows').querySelector('.lane');
  const ph = $('playhead');
  if (lane) {
    const x0 = lane.offsetLeft, w = lane.clientWidth;
    ph.style.left = `${x0 + (w * t) / T}px`;
    ph.style.height = `${$('tracks').scrollHeight}px`;
  }
}

function frame(now) {
  const dt = Math.min(100, now - (frame.last ?? now));
  frame.last = now;
  if (scene && !scrubbing && !tl().paused) { tl().tick(dt); paint(); }
  requestAnimationFrame(frame);
}

// ---- panels ---------------------------------------------------------------------------------------
/** Redraw the panels. 	yping: a form being typed in, left alone until the field is committed. */
function render(typing = null) {
  $('sceneName').value = spec.name ?? '';
  $('undo').disabled = !history.canUndo;
  $('redo').disabled = !history.canRedo;
  renderNodes();
  if (typing !== 'inspector') keepFocus($('inspector'), renderInspector);
  renderTracks();
  if (typing !== 'entry') keepFocus($('entry'), renderEntry);
  renderJSON();
  drawSelection();
  drawTime();
}

/** Re-render a form without losing the field being typed in (or its caret). */
function keepFocus(box, build) {
  const a = document.activeElement;
  const key = box.contains(a) ? a.dataset.key : null;
  const st = key ? { s: a.selectionStart, e: a.selectionEnd, v: a.value, raw: 'raw' in a.dataset } : null;
  build();
  if (!key) return;
  const b = box.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (!b) return;
  if (st.raw) b.value = st.v;
  b.focus();
  try { b.setSelectionRange(st.s, st.e); } catch {}
}

const colorCss = (c) => (c && typeof c === 'object' ? `hsl(${c.hue ?? 0} ${c.sat ?? 70}% ${c.light ?? 60}%)` : c || 'var(--fg)');

function renderNodes() {
  const list = $('nodes');
  const ids = E.nodeIds(spec);
  // Top of the list is drawn last (on top), like layers in a drawing app.
  list.innerHTML = ids.map((id, k) => ({ id, n: spec.nodes[k] })).reverse().map(({ id, n }) => `
    <li data-id="${esc(id)}" class="${id === sel ? 'on' : ''} ${n.visible === false ? 'hidden' : ''}">
      <span class="swatch" style="background:${esc(colorCss(n.color))}"></span>
      <span class="id">${esc(id)}</span><span class="type">${esc(n.type)}</span>
      <span class="tools">
        <button data-act="vis" title="${n.visible === false ? 'show' : 'hide'}">${n.visible === false ? 'show' : 'hide'}</button>
        <button data-act="up" title="draw later (move up)">↑</button>
        <button data-act="down" title="draw earlier (move down)">↓</button>
        <button data-act="del" title="delete (del)">×</button>
      </span>
    </li>`).join('');
}

$('nodes').addEventListener('click', (e) => {
  const li = e.target.closest('li');
  if (!li) return;
  const id = li.dataset.id, act = e.target.dataset.act;
  if (act === 'vis') { const n = spec.nodes[E.nodeIds(spec).indexOf(id)]; commit(E.setNodeProp(spec, id, 'visible', n.visible === false ? undefined : false)); }
  else if (act === 'up') commit(E.reorderNode(spec, id, +1));
  else if (act === 'down') commit(E.reorderNode(spec, id, -1));
  else if (act === 'del') deleteSelected(id);
  else select(id);
});

function select(id) {
  sel = id;
  history.seal();
  render();
}

function deleteSelected(id = sel) {
  if (!id) return;
  const n = E.entriesFor(spec, id).length;
  if (sel === id) sel = null;
  selEntry = null;
  commit(E.deleteNode(spec, id));
  flash(`deleted ${id}${n ? ` and ${n} timeline entr${n === 1 ? 'y' : 'ies'}` : ''} (ctrl+z to undo)`);
}

// --- node inspector
function field(key, value, { label = key, cls = '', kind = 'text', options, placeholder = '', title = '' } = {}) {
  const l = `<label class="${cls}" title="${esc(title || label)}">${esc(label)}</label>`;
  if (kind === 'select') return `${l}<select data-key="${esc(key)}">${options.map(([v, t]) => `<option value="${esc(v)}"${v === (value ?? '') ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  if (kind === 'check') return `${l}<input type="checkbox" data-key="${esc(key)}"${value ? ' checked' : ''}>`;
  if (kind === 'area') return `${l}<textarea data-key="${esc(key)}" spellcheck="false" placeholder="${esc(placeholder)}">${esc(fmt(value))}</textarea>`;
  if (kind === 'color') {
    const hex = typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : '#d8d4c8';
    return `${l}<span class="colorRow"><input type="text" data-key="${esc(key)}" value="${esc(fmt(value))}" placeholder="#rrggbb or {&quot;hue&quot;: 200}" spellcheck="false"><input type="color" data-key="${esc(key)}:pick" value="${hex}"></span>`;
  }
  return `${l}<input type="text" data-key="${esc(key)}" value="${esc(fmt(value))}" placeholder="${esc(placeholder)}" spellcheck="false">`;
}

function renderInspector() {
  const box = $('inspector');
  const k = sel ? E.nodeIds(spec).indexOf(sel) : -1;
  if (k < 0) { $('inspectTitle').textContent = 'Node'; box.innerHTML = '<p class="dim note">Click something on the stage, or a node in the list.</p>'; return; }
  const ns = spec.nodes[k], schema = NODE_SCHEMA[ns.type] ?? { animatable: [], config: {} };
  const anim = E.animatedProps(spec, sel);
  $('inspectTitle').textContent = `Node: ${ns.type}`;
  const others = E.nodeIds(spec).filter((id) => id !== sel);
  const done = new Set(['id', 'type', 'visible', 'blend', 'mask', 'maskInvert', 'color', 'opacity']);
  const html = [
    field('id', sel, { title: 'renaming updates the timeline, masks and followers' }),
    field('visible', ns.visible !== false, { kind: 'check', title: 'hidden nodes still work as masks' }),
    field('blend', ns.blend ?? 'normal', { kind: 'select', options: BLEND_MODES.map((b) => [b, b]) }),
    field('opacity', ns.opacity, { placeholder: '1', cls: anim.has('opacity') ? 'anim' : '' }),
    field('mask', ns.mask ?? '', { kind: 'select', options: [['', 'none'], ...others.map((id) => [id, id])] }),
    ns.mask ? field('maskInvert', ns.maskInvert, { kind: 'check', label: 'invert mask' }) : '',
    field('color', ns.color, { kind: 'color', cls: ['hue', 'sat', 'light'].some((p) => anim.has(p)) ? 'anim' : '' }),
    '<div class="sep"></div>',
  ];
  for (const key of schema.animatable) {
    if (key === 'opacity') continue;
    done.add(key);
    const def = loadDefault(ns.type, key);
    html.push(field(key, ns[key], { placeholder: fmt(def), cls: anim.has(key) ? 'anim' : '', title: anim.has(key) ? `${key} is animated: this is where it starts` : key }));
  }
  if (Object.keys(schema.config).length) html.push('<div class="sep"></div>');
  for (const [key, def] of Object.entries(schema.config)) {
    done.add(key);
    if (key === 'align') html.push(field(key, ns[key] ?? 'left', { kind: 'select', options: ['left', 'center', 'right'].map((a) => [a, a]) }));
    else if (key === 'text') html.push(field(key, ns[key], { kind: ns.type === 'text' ? 'area' : 'text' }));
    else if (key === 'path' && ns.type === 'follower') {
      const paths = others.filter((id) => spec.nodes[E.nodeIds(spec).indexOf(id)].type === 'path');
      html.push(field(key, ns[key], { placeholder: paths.length ? `"${paths[0]}" or {"type": "circle"}` : '{"type": "circle"}', title: 'a path node id, or a path object' }));
    } else html.push(field(key, ns[key], { placeholder: fmt(def), kind: def && typeof def === 'object' ? 'area' : 'text' }));
  }
  for (const key of Object.keys(ns)) if (!done.has(key)) html.push(field(key, ns[key], { kind: ns[key] && typeof ns[key] === 'object' ? 'area' : 'text' }));
  const entries = E.entriesFor(spec, sel);
  html.push('<div class="sep"></div>');
  if (anim.size) html.push(`<p class="note"><span style="color:var(--sel)">~</span> animated by the timeline: the value here is where it starts.</p>`);
  html.push(`<p class="note">${entries.length ? `In ${entries.length} timeline entr${entries.length === 1 ? 'y' : 'ies'} (highlighted below).` : 'Not in the timeline yet: <b>+ tween</b> adds one.'}</p>`);
  html.push('<p class="note">Numbers are cells; "50%" is a share of the stage.</p>');
  box.innerHTML = html.join('');
}

const DEFAULTS = {};
function loadDefault(type, key) {
  // The type's defaults, read from a throwaway node (so the editor never repeats them).
  if (!DEFAULTS[type]) DEFAULTS[type] = safe(() => loadScene({ nodes: [{ id: 'n', type, ...NODE_SCHEMA[type].template }] }, size).nodes[0]) ?? {};
  return key in (NODE_SCHEMA[type].template ?? {}) ? undefined : DEFAULTS[type][key];
}

function onInspector(e) {
  const el = e.target, key = el.dataset.key;
  if (!key || !sel) return;
  if (key === 'id') {
    if (e.type !== 'change') return; // rename on enter / blur, not per keystroke
    try { const to = el.value.trim(); const next = E.renameNode(spec, sel, to); sel = to; commit(next); }
    catch (err) { flash(err.message); el.value = sel; }
    return;
  }
  let value;
  if (el.type === 'checkbox') value = key === 'visible' ? (el.checked ? undefined : false) : el.checked || undefined;
  else if (key === 'color:pick') { commit(E.setNodeProp(spec, sel, 'color', el.value), { key: `node:${sel}:color` }); return; }
  else if (el.tagName === 'SELECT') value = el.value === '' || (key === 'blend' && el.value === 'normal') || (key === 'align' && el.value === 'left') ? undefined : el.value;
  else value = parse(el.value, key);
  let next = E.setNodeProp(spec, sel, key, value);
  if (key === 'mask' && value === undefined) next = E.setNodeProp(next, sel, 'maskInvert', undefined);
  // While typing, leave the form alone (keeps the field's own undo and IME); refresh on change.
  commit(next, { key: `node:${sel}:${key}`, typing: e.type === 'input' && (el.type === 'text' || el.tagName === 'TEXTAREA') ? 'inspector' : null });
}
$('inspector').addEventListener('input', onInspector);
$('inspector').addEventListener('change', (e) => { onInspector(e); history.seal(); }); // a committed field ends its undo step

// --- tracks
function entryName(e) {
  if ('label' in e) return `◆ ${e.label}`;
  if ('wait' in e) return `wait ${e.wait}`;
  const props = Object.keys(e).filter((k) => !ENTRY_META.has(k));
  return `${[].concat(e.target).join(', ')}  ${props.join(' ')}${e.set ? ' (set)' : ''}`;
}

function renderTracks() {
  const T = span(), entries = spec.timeline ?? [];
  const spans = scene?.entries ?? [];
  const stale = !!error;
  const mine = new Set(sel ? E.entriesFor(spec, sel) : []);
  const pct = (t) => `${(100 * t) / T}%`;
  $('rows').innerHTML = entries.map((e, i) => {
    const s = stale ? null : spans[i];
    let mark = '';
    if (s && s.kind === 'label') mark = `<span class="flag" style="left:${pct(s.start)}"></span>`;
    else if (s) mark = `<span class="bar ${s.kind}" style="left:${pct(s.start)};width:${pct(Math.max(0, s.end - s.start))}" title="${Math.round(s.start)}–${Math.round(s.end)} ms"></span>`;
    const name = entryName(e);
    return `<div class="track ${i === selEntry ? 'on' : ''} ${mine.has(i) ? 'mine' : ''} ${!s ? 'bad' : ''}" data-i="${i}">
      <span class="name" title="${esc(name)}">${esc(name)}</span><span class="lane">${mark}</span></div>`;
  }).join('') || '<div class="track"><span class="name">no entries yet</span><span class="lane"></span></div>';
  // Ruler: ticks every 100 / 250 / 500 ms / 1 s / ..., plus the labels.
  const step = [100, 200, 250, 500, 1000, 2000, 5000, 10000].find((s) => T / s <= 12) ?? 20000;
  const lane = $('rows').querySelector('.lane');
  const x0 = lane?.offsetLeft ?? 170, w = lane?.clientWidth ?? 1;
  const at = (t) => `${x0 + (w * t) / T}px`;
  const ticks = [];
  for (let t = 0; t <= T + 1; t += step) ticks.push(`<span style="left:${at(t)}">${t >= 1000 ? `${t / 1000}s` : t}</span>`);
  for (const [name, t] of Object.entries(tl()?.labels ?? {})) ticks.push(`<span class="lbl" style="left:${at(t)};top:15px">${esc(name)}</span>`);
  $('ruler').innerHTML = ticks.join('');
}

function laneTime(e) {
  const lane = $('rows').querySelector('.lane');
  const r = lane.getBoundingClientRect();
  return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * span();
}
function seekTo(ms) { if (!scene) return; tl().seek(ms); paint(); }

$('rows').addEventListener('click', (e) => {
  const row = e.target.closest('.track');
  if (!row?.dataset.i) return;
  selEntry = +row.dataset.i;
  const s = scene?.entries[selEntry];
  if (s) { tl().pause(); seekTo(e.target.closest('.lane') ? laneTime(e) : s.start); }
  render();
});
$('ruler').addEventListener('pointerdown', (e) => {
  scrubbing = true;
  tl()?.pause();
  $('ruler').setPointerCapture(e.pointerId);
  seekTo(laneTime(e));
});
$('ruler').addEventListener('pointermove', (e) => { if (scrubbing && $('ruler').hasPointerCapture(e.pointerId)) seekTo(laneTime(e)); });
$('ruler').addEventListener('pointerup', () => { scrubbing = false; });

// --- entry inspector
function renderEntry() {
  const box = $('entry'), e = selEntry !== null ? spec.timeline?.[selEntry] : null;
  if (!e) { $('entryTitle').textContent = 'Timeline entry'; box.innerHTML = '<p class="dim note">Click a row in the timeline below the stage.</p>'; return; }
  const s = !error ? scene?.entries[selEntry] : null;
  const kind = 'label' in e ? 'label' : 'wait' in e ? 'wait' : e.set ? 'set' : 'tween';
  $('entryTitle').textContent = `Entry ${selEntry + 1}: ${kind}${s ? `  ${Math.round(s.start)}–${Math.round(s.end)} ms` : ''}`;
  const html = [];
  if (kind === 'label') html.push(field('label', e.label));
  else if (kind === 'wait') html.push(field('wait', e.wait, { title: 'ms' }));
  else {
    html.push(field('target', e.target, { title: '"id", "id.part" (chars, words, lines, letters) or a list' }));
    if (kind === 'tween') {
      html.push(field('duration', e.duration, { placeholder: '1000' }));
      html.push(`<label>ease</label><input type="text" data-key="ease" list="eases" value="${esc(fmt(e.ease))}" placeholder="out(2)" spellcheck="false">`);
      html.push(field('delay', e.delay, { placeholder: '0 or {"stagger": 50}' }));
    }
  }
  html.push(field('at', e.at, { placeholder: 'end of the timeline', title: '500, "+=100", "<", "<<", "label", "label+=200"' }));
  html.push(`<label>entry</label><textarea data-key="entry" data-raw spellcheck="false" style="min-height:90px">${esc(JSON.stringify(e, null, 1).replace(/\n\s*/g, ' '))}</textarea>`);
  html.push(`<div class="full row"><button data-act="up">↑ earlier</button><button data-act="down">↓ later</button><button data-act="dup">duplicate</button><button data-act="del">delete</button></div>`);
  box.innerHTML = html.join('');
}

function onEntry(ev) {
  const el = ev.target, key = el.dataset.key;
  if (!key || selEntry === null) return;
  const e = spec.timeline[selEntry];
  if (key === 'entry') {
    try { const v = JSON.parse(el.value); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('an entry is an object'); el.classList.remove('bad'); commit(E.setEntry(spec, selEntry, v), { key: `entry:${selEntry}:json`, typing: 'entry' }); }
    catch { el.classList.add('bad'); }
    return;
  }
  let value = key === 'at' && /^-?\d+(\.\d+)?$/.test(el.value.trim()) ? Number(el.value) : parse(el.value, key === 'at' || key === 'ease' ? 'label' : key);
  if (key === 'at' && typeof value === 'string' && value.trim().startsWith('{')) value = parse(value, 'x');
  const next = { ...e };
  if (value === undefined) delete next[key]; else next[key] = value;
  commit(E.setEntry(spec, selEntry, next), { key: `entry:${selEntry}:${key}`, typing: 'entry' });
}
$('entry').addEventListener('input', onEntry);
// Committed (enter / blur): now refresh the form, so the other fields catch up.
$('entry').addEventListener('change', () => { history.seal(); keepFocus($('entry'), renderEntry); });
$('entry').addEventListener('click', (ev) => {
  const act = ev.target.dataset.act;
  if (!act || selEntry === null) return;
  if (act === 'up' || act === 'down') { const [next, j] = E.moveEntry(spec, selEntry, act === 'up' ? -1 : 1); selEntry = j; commit(next); }
  else if (act === 'dup') { const [next, j] = E.addEntry(spec, spec.timeline[selEntry], selEntry); selEntry = j; commit(next); }
  else if (act === 'del') { const next = E.deleteEntry(spec, selEntry); selEntry = null; commit(next); }
});

$('addEntry').onclick = () => {
  const target = sel ?? E.nodeIds(spec)[0];
  if (!target) { flash('add a node first'); return; }
  // A relative change, so the new tween starts from wherever the node already is and nothing
  // before it changes (an [0, 1] from-value would hide the node until the tween starts).
  const type = spec.nodes[E.nodeIds(spec).indexOf(target)].type;
  const prop = { shape: { rotate: '+=90' }, path: { end: 1 }, follower: { progress: '+=0.25' } }[type] ?? { y: '+=2' };
  const entry = { target, ...prop, duration: 600, ease: 'outQuad' };
  if (selEntry !== null) entry.at = '<';
  const [next, j] = E.addEntry(spec, entry, selEntry ?? undefined);
  selEntry = j;
  commit(next);
};
$('addLabel').onclick = () => {
  const names = new Set((spec.timeline ?? []).map((e) => e.label));
  let k = 1;
  while (names.has(`label${k}`)) k++;
  const [next, j] = E.addEntry(spec, { label: `label${k}` }, selEntry ?? undefined);
  selEntry = j;
  commit(next);
};

// --- whole-scene JSON
function renderJSON() {
  const ta = $('json');
  if (document.activeElement === ta) return; // never rewrite what's being typed
  ta.value = formatScene(spec);
  ta.classList.remove('bad');
  $('jsonState').textContent = '';
  $('jsonState').classList.remove('bad');
}
let jsonTimer;
$('json').addEventListener('input', () => {
  clearTimeout(jsonTimer);
  jsonTimer = setTimeout(() => {
    const ta = $('json'), state = $('jsonState');
    try {
      const next = JSON.parse(ta.value);
      loadScene(next, size); // only apply what loads
      ta.classList.remove('bad'); state.classList.remove('bad'); state.textContent = '(applied)';
      fixSelectionFor(next);
      commit(next, { key: 'json' });
    } catch (err) {
      ta.classList.add('bad'); state.classList.add('bad'); state.textContent = `: ${err.message}`;
    }
  }, 250);
});
$('json').addEventListener('blur', () => { if (!$('json').classList.contains('bad')) renderJSON(); history.seal(); });
function fixSelectionFor(next) {
  if (sel && !E.nodeIds(next).includes(sel)) sel = null;
  if (selEntry !== null && selEntry >= (next.timeline ?? []).length) selEntry = null;
}

// ---- stage: select and drag -------------------------------------------------------------------
function cellAt(e) {
  const r = stage.getBoundingClientRect();
  return [(e.clientX - r.left - size.padL) / size.cw, (e.clientY - r.top - size.padT) / size.ch];
}
function inBounds(id, x, y) {
  const b = safe(() => scene.bounds(id));
  return b && x >= b.x0 - 0.5 && x < b.x1 + 0.5 && y >= b.y0 - 0.5 && y < b.y1 + 0.5;
}

let dragFrame = 0, dragNext = null;
stage.addEventListener('pointerdown', (e) => {
  if (!scene || error) return;
  const [x, y] = cellAt(e);
  const keep = sel && inBounds(sel, x, y);
  const hit = keep ? scene.byId(sel) : scene.hitTest(x, y, { radius: 1 });
  if (!hit) { if (sel) select(null); return; }
  if (hit.id !== sel) select(hit.id);
  const node = spec.nodes[E.nodeIds(spec).indexOf(hit.id)];
  if (node.type === 'follower' && typeof node.path === 'string') { flash(`${hit.id} rides "${node.path}": drag that instead`); return; }
  drag = { id: hit.id, x0: x, y0: y, base: spec, key: `drag:${++dragN}` };
  stage.setPointerCapture(e.pointerId);
  const anim = E.animatedProps(spec, hit.id);
  if (anim.has('x') || anim.has('y')) flash(`${hit.id}: x / y are animated, so dragging moves where they start`);
});
stage.addEventListener('pointermove', (e) => {
  if (!scene) return;
  const [x, y] = cellAt(e);
  if (!drag) { stage.style.cursor = (sel && inBounds(sel, x, y)) || safe(() => scene.hitTest(x, y, { radius: 1 })) ? 'move' : 'default'; return; }
  const dx = Math.round((x - drag.x0) * 2) / 2, dy = Math.round((y - drag.y0) * 2) / 2;
  dragNext = dx || dy ? E.moveNode(drag.base, drag.id, dx, dy, size) : drag.base;
  if (!dragFrame) dragFrame = requestAnimationFrame(flushDrag);
});
function flushDrag() {
  dragFrame = 0;
  if (dragNext && drag) { commit(dragNext, { key: drag.key }); dragNext = null; }
}
const endDrag = (e) => {
  if (!drag) return;
  if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
  if (dragFrame) { cancelAnimationFrame(dragFrame); flushDrag(); }
  drag = null;
  history.seal();
};
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);

// ---- transport and header ------------------------------------------------------------------------
const togglePlay = () => { if (!scene) return; tl().paused ? tl().play() : tl().pause(); drawTime(); };
$('play').onclick = togglePlay;
scrub.addEventListener('input', () => { scrubbing = true; tl()?.pause(); seekTo((scrub.value / 1000) * span()); });
scrub.addEventListener('change', () => { scrubbing = false; });
$('speed').onchange = (e) => { speed = +e.target.value; if (tl()) tl().playbackRate = speed; };
$('undo').onclick = undo;
$('redo').onclick = redo;
$('sceneName').addEventListener('input', (e) => commit({ ...spec, name: e.target.value || undefined }, { key: 'name' }));
$('sceneName').addEventListener('change', () => history.seal());

$('addType').innerHTML = NODE_TYPES.map((t) => `<option value="${t}">${t}</option>`).join('');
$('addNode').onclick = () => {
  const [next, id] = E.addNode(spec, $('addType').value);
  sel = id;
  commit(next);
  if (tl()?.paused) paint();
};

$('newScene').onchange = async (e) => {
  const v = e.target.value;
  e.target.value = '';
  if (v === 'blank') open(BLANK, 'new blank scene (ctrl+z to go back)');
  else if (v) open(await fetch(`scenes/${v}.json`).then((r) => r.json()), `loaded scenes/${v}.json (ctrl+z to go back)`);
};
$('open').onclick = () => $('file').click();
$('file').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try { open(JSON.parse(await f.text()), `opened ${f.name}`); }
  catch (err) { flash(`${f.name}: ${err.message}`); }
};
const fileName = () => `${(spec.name || 'scene').replace(/[^\w-]+/g, '-')}.json`;
$('save').onclick = () => { download(formatScene(spec) + '\n', fileName(), 'application/json'); flash(`saved ${fileName()}`); };
$('embed').onclick = async () => {
  try { await navigator.clipboard.writeText(E.embedSnippet(spec)); flash('copied an <ascii-motion> tag with the scene inline'); }
  catch { flash('the clipboard is blocked here'); }
};

async function exportBlob(fmt, onProgress) {
  const fps = fmt === 'webm' ? 30 : 15;
  const fresh = loadScene(spec, size), s = new Surface(size.cols, size.rows, size.aspect);
  const frames = record({ timeline: fresh.timeline, draw: (x) => fresh.draw(x), ramp: fresh.ramp }, s, { fps });
  if (fmt === 'gif') return exportGIF(frames, { fps, onProgress });
  if (fmt === 'webm') return exportWebM(frames, { fps, onProgress });
  if (fmt === 'svg') return new Blob([toAnimatedSVG(frames, { fps, cw: size.cw, ch: size.ch })], { type: 'image/svg+xml' });
  return new Blob([frames.map((f) => toText(f)).join('\n\f\n')], { type: 'text/plain' });
}
$('export').onclick = async () => {
  const btn = $('export'), fmt = $('exportFmt').value;
  btn.disabled = true;
  try { download(await exportBlob(fmt, (p) => { btn.textContent = `${Math.round(p * 100)}%`; }), fileName().replace(/\.json$/, `.${fmt}`)); }
  catch (err) { flash(`export failed: ${err.message}`); }
  finally { btn.disabled = false; btn.textContent = 'export'; }
};

// ---- keys -----------------------------------------------------------------------------------------
// A run of arrow presses is one undo step; letting go of the key ends it.
addEventListener('keyup', (e) => { if (e.key.startsWith('Arrow')) history.seal(); });
addEventListener('keydown', (e) => {
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'range';
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && k === 's') { e.preventDefault(); $('save').click(); return; }
  if (typing) return; // text fields keep their own undo, arrows and delete
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (e.key === ' ') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'Escape') { sel = null; selEntry = null; render(); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); deleteSelected(); }
  else if (e.key.startsWith('Arrow')) {
    e.preventDefault();
    const d = e.shiftKey ? 5 : 1;
    const [dx, dy] = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
    if (sel) {
      const n = spec.nodes[E.nodeIds(spec).indexOf(sel)];
      if (n.type === 'follower' && typeof n.path === 'string') return;
      commit(E.moveNode(spec, sel, dx, dy, size), { key: `nudge:${sel}` });
    } else if (dx) { tl()?.pause(); seekTo(Math.max(0, Math.min(span(), local() + dx * 50))); }
  }
});

let resizeTimer;
addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { size = measure(); rebuild(); render(); }, 150); });

// ---- start ------------------------------------------------------------------------------------------
$('eases').innerHTML = [...EASE_NAMES, 'spring(.5, 800)', 'cubicBezier(.2, .8, .2, 1)', 'steps(5)']
  .map((n) => `<option value="${esc(n)}">`).join('');

size = measure();
let start = null;
try { start = JSON.parse(localStorage.getItem(STORE)); } catch {}
if (!start || !Array.isArray(start.nodes)) start = await fetch('scenes/intro.json').then((r) => r.json());
open(start);
requestAnimationFrame(frame);

// For poking at things from devtools (and checks while the page isn't visible).
window.editor = {
  get spec() { return spec; }, get scene() { return scene; }, get history() { return history; },
  get selected() { return sel; }, get error() { return error; }, get size() { return size; },
  commit, select, undo, redo, seekTo, paint, open, E,
  /** Seek and return the stage as text. */
  frameAt(ms) { tl()?.pause(); seekTo(ms); return stage.textContent; },
};
