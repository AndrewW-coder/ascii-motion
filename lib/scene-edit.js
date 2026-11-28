// Editing scene specs: the logic behind the editor, with no DOM so it can be tested in Node.
// Every function takes a spec and returns a new one (the input is never changed), so the editor
// can keep each version for undo and rebuild the scene from it.
import { unitResolver, NODE_SCHEMA, NODE_TYPES } from './scene.js';

const clone = (v) => structuredClone(v);
const round = (v, step = 0.1) => Math.round(v / step) * step;
const tidy = (v) => +round(v).toFixed(1);

// ---- units ----------------------------------------------------------------------------------

const UNIT_RE = /^(-?[\d.]+)%([whs])?$/;

/** A spec value in cells, for a property key: '50%' -> cells, numbers as they are. */
export function toCells(key, v, size) {
  const n = unitResolver(size)(key, v);
  return typeof n === 'number' ? n : Number(n) || 0;
}

/**
 * Write a value in cells back in the form `like` was written in: '50%' stays a percentage of the
 * same side, '58%s' keeps its suffix, a plain number stays cells. Rounded to tenths.
 */
export function fromCells(key, cells, like, size) {
  const m = typeof like === 'string' ? UNIT_RE.exec(like.trim()) : null;
  if (!m) return tidy(cells);
  const per = toCells(key, `100%${m[2] ?? ''}`, size) / 100;
  return `${tidy(per ? cells / per : 0)}%${m[2] ?? ''}`;
}

// ---- nodes ----------------------------------------------------------------------------------

const nodeIndex = (spec, id) => {
  const k = (spec.nodes ?? []).findIndex((n, i) => (n.id ?? `${n.type}${i}`) === id);
  if (k < 0) throw new Error(`no node "${id}"`);
  return k;
};

/** Ids as loadScene assigns them (nodes without an id get type + index). */
export const nodeIds = (spec) => (spec.nodes ?? []).map((n, i) => n.id ?? `${n.type}${i}`);

export function uniqueId(spec, base) {
  const ids = new Set(nodeIds(spec));
  if (!ids.has(base)) return base;
  let k = 2;
  while (ids.has(`${base}${k}`)) k++;
  return `${base}${k}`;
}

/** Add a node of a type from its template (or `over` merged on top). Returns [spec, id]. */
export function addNode(spec, type, over = {}) {
  if (!NODE_SCHEMA[type]) throw new Error(`unknown type "${type}" (${NODE_TYPES.join(', ')})`);
  const out = clone(spec);
  const id = uniqueId(out, over.id ?? type);
  (out.nodes ??= []).push({ id, type, ...clone(NODE_SCHEMA[type].template), ...over, id });
  return [out, id];
}

/** Set (or with undefined, remove) a key on a node. `key` may be a path like 'path.x'. */
export function setNodeProp(spec, id, key, value) {
  const out = clone(spec);
  const node = out.nodes[nodeIndex(out, id)];
  const keys = key.split('.');
  let obj = node;
  for (const k of keys.slice(0, -1)) obj = obj[k] ??= {};
  const last = keys.at(-1);
  if (value === undefined) delete obj[last]; else obj[last] = value;
  return out;
}

/** Move a node earlier (-1) or later (+1) in the draw order. */
export function reorderNode(spec, id, delta) {
  const out = clone(spec);
  const k = nodeIndex(out, id), j = Math.max(0, Math.min(out.nodes.length - 1, k + delta));
  const [n] = out.nodes.splice(k, 1);
  out.nodes.splice(j, 0, n);
  return out;
}

const splitTarget = (t) => { const s = String(t), d = s.indexOf('.'); return d < 0 ? [s, ''] : [s.slice(0, d), s.slice(d)]; };

/** Rename a node and every reference to it: timeline targets, masks, followers' paths. */
export function renameNode(spec, from, to) {
  if (from === to) return spec;
  if (!/^[\w-]+$/.test(to)) throw new Error(`"${to}" is not a valid id (letters, digits, _ and -)`);
  if (nodeIds(spec).includes(to)) throw new Error(`there is already a node "${to}"`);
  const out = clone(spec);
  out.nodes[nodeIndex(out, from)].id = to;
  for (const n of out.nodes) {
    if (n.mask === from) n.mask = to;
    if (n.type === 'follower' && n.path === from) n.path = to;
    if (n.collide != null) n.collide = [].concat(n.collide).map((c) => (c === from ? to : c));
  }
  const re = (t) => { const [id, part] = splitTarget(t); return id === from ? to + part : t; };
  for (const e of out.timeline ?? []) {
    if (!('target' in e)) continue;
    e.target = Array.isArray(e.target) ? e.target.map(re) : re(e.target);
  }
  return out;
}

/**
 * Delete a node and what depended on it, so the scene still loads: timeline entries that only
 * targeted it go (arrays lose just that target), masks on it are dropped, and followers riding
 * it get a copy of its path inline.
 */
export function deleteNode(spec, id) {
  const out = clone(spec);
  const [gone] = out.nodes.splice(nodeIndex(out, id), 1);
  for (const n of out.nodes) {
    if (n.mask === id) { delete n.mask; delete n.maskInvert; }
    if (n.type === 'follower' && n.path === id) n.path = clone(gone.path ?? { type: 'circle' });
    if (n.collide != null) {
      n.collide = [].concat(n.collide).filter((c) => c !== id);
      if (!n.collide.length) delete n.collide;
    }
  }
  const hits = (t) => splitTarget(t)[0] === id;
  out.timeline = (out.timeline ?? []).filter((e) => {
    if (!('target' in e)) return true;
    if (!Array.isArray(e.target)) return !hits(e.target);
    e.target = e.target.filter((t) => !hits(t));
    if (e.target.length === 1) e.target = e.target[0];
    return e.target.length > 0;
  });
  return out;
}

/** Shift a node by (dx, dy) cells, keeping the units its position was written in. */
export function moveNode(spec, id, dx, dy, size) {
  const out = clone(spec);
  const node = out.nodes[nodeIndex(out, id)];
  const shift = (obj, kx, ky) => {
    obj[kx] = fromCells(kx, toCells(kx, obj[kx] ?? 0, size) + dx, obj[kx], size);
    obj[ky] = fromCells(ky, toCells(ky, obj[ky] ?? 0, size) + dy, obj[ky], size);
  };
  const shiftPath = (p) => {
    if (!p || typeof p !== 'object') return;
    if (p.points) p.points = p.points.map(([x, y]) => [fromCells('x', toCells('x', x, size) + dx, x, size), fromCells('y', toCells('y', y, size) + dy, y, size)]);
    else shift(p, 'x', 'y');
  };
  if (node.type === 'path') shiftPath(node.path ??= { type: 'circle' });
  else if (node.type === 'follower') { if (typeof node.path === 'object') shiftPath(node.path); }
  else shift(node, 'x', 'y');
  return out;
}

/**
 * Which of a node's own properties the timeline animates. Tweens on its parts ("title.letters")
 * move the parts, not the node, so they don't count.
 */
export function animatedProps(spec, id) {
  const props = new Set();
  for (const e of spec.timeline ?? []) {
    if (!('target' in e)) continue;
    const ts = Array.isArray(e.target) ? e.target : [e.target];
    if (!ts.some((t) => String(t) === id)) continue;
    for (const k of Object.keys(e)) if (!['target', 'at', 'set', 'duration', 'delay', 'ease', 'loop', 'alternate'].includes(k)) props.add(k);
  }
  return props;
}

/** Timeline entries (by index) that target a node. */
export function entriesFor(spec, id) {
  return (spec.timeline ?? []).flatMap((e, i) => {
    if (!('target' in e)) return [];
    const ts = Array.isArray(e.target) ? e.target : [e.target];
    return ts.some((t) => splitTarget(t)[0] === id) ? [i] : [];
  });
}

// ---- timeline entries -----------------------------------------------------------------------

export function setEntry(spec, index, entry) {
  const out = clone(spec);
  out.timeline[index] = clone(entry);
  return out;
}

/** Insert an entry after `index` (or at the end). Returns [spec, newIndex]. */
export function addEntry(spec, entry, index = (spec.timeline ?? []).length - 1) {
  const out = clone(spec);
  (out.timeline ??= []).splice(index + 1, 0, clone(entry));
  return [out, index + 1];
}

export function deleteEntry(spec, index) {
  const out = clone(spec);
  out.timeline.splice(index, 1);
  return out;
}

export function moveEntry(spec, index, delta) {
  const out = clone(spec);
  const j = Math.max(0, Math.min(out.timeline.length - 1, index + delta));
  const [e] = out.timeline.splice(index, 1);
  out.timeline.splice(j, 0, e);
  return [out, j];
}

// ---- history --------------------------------------------------------------------------------

/**
 * Undo / redo over spec snapshots. push(spec, key): consecutive pushes with the same key
 * (one drag, one text field being typed in) merge into one step.
 */
export class History {
  constructor(spec, limit = 200) { this.stack = [clone(spec)]; this.at = 0; this.limit = limit; this.key = null; }
  get current() { return this.stack[this.at]; }
  get canUndo() { return this.at > 0; }
  get canRedo() { return this.at < this.stack.length - 1; }
  push(spec, key = null) {
    this.stack.length = this.at + 1;
    if (key && key === this.key && this.at > 0) this.stack[this.at] = clone(spec);
    else { this.stack.push(clone(spec)); this.at++; }
    this.key = key;
    if (this.stack.length > this.limit) { this.stack.shift(); this.at--; }
    return this.current;
  }
  /** End merging: the next push starts a new step even with the same key. */
  seal() { this.key = null; }
  undo() { if (this.canUndo) this.at--; this.key = null; return clone(this.current); }
  redo() { if (this.canRedo) this.at++; this.key = null; return clone(this.current); }
}

// ---- sharing --------------------------------------------------------------------------------

/** An <ascii-motion> tag with the scene inline. */
export function embedSnippet(spec, { src = 'motion/lib/element.js', height = 360 } = {}) {
  const json = JSON.stringify(spec).replace(/<\//g, '<\\/');
  return `<script type="module" src="${src}"></script>\n<ascii-motion style="height: ${height}px">\n  <script type="application/json">${json}</script>\n</ascii-motion>`;
}
