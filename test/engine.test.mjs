// node motion/test/engine.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadScene, formatScene, collectIncludes } from '../lib/scene.js';
import { frameOf, toText, toANSI, toHTML, toSVG, toAnimatedSVG, record, parseColor, encodeGIF, utils } from '../lib/index.js';
import { animate, createTimeline, stagger, parseEase, spring, steps, cubicBezier, EASE_NAMES, Surface,
  springParams, springState, createAnimatable, createDraggable,
  splitText, scrambleText, createPath, paths, createDrawable, createMotionPath, strokeChar, sdf, morph, createShape } from '../lib/index.js';

let passed = 0;
// Async tests are chained so they run in order; the summary prints once everything has settled.
let chain = Promise.resolve();
const test = (name, fn) => { chain = chain.then(fn).then(() => { passed++; console.log('ok', name); }); };
process.on('beforeExit', () => { if (passed) console.log(`\n${passed} tests passed`); passed = 0; });
chain.catch(() => {});
const near = (a, b, eps = 1e-6, msg) => assert.ok(Math.abs(a - b) < eps, msg ?? `${a} != ${b}`);

test('every ease starts at 0 and ends at 1', () => {
  const names = [...EASE_NAMES, 'in', 'out(3)', 'outIn', 'outInQuad', 'inBounce', 'inOutExpo', 'inBack(3)', 'steps(4)'];
  const fns = [...names.map((n) => [n, parseEase(n)]), ['spring', spring({ bounce: 0.6 })], ['spring-', spring({ bounce: -0.3 })],
    ['bezier', cubicBezier(0.7, -0.4, 0.2, 1.4)], ['steps', steps(5)]];
  for (const [n, f] of fns) {
    near(f(0), 0, 1e-6, `${n}(0) = ${f(0)}`);
    near(f(1), 1, 1e-6, `${n}(1) = ${f(1)}`);
  }
  assert.throws(() => parseEase('wobbly'));
});

test('ease shapes', () => {
  near(parseEase('inQuad')(0.5), 0.25);
  near(parseEase('outQuad')(0.5), 0.75);
  near(parseEase('inOutQuad')(0.5), 0.5);
  assert.ok(parseEase('outBack')(0.6) > 1, 'outBack overshoots');
  assert.ok(spring({ bounce: 0.6 }).settlingDuration > 600);
  near(cubicBezier(0.25, 0.25, 0.75, 0.75)(0.3), 0.3, 1e-4);
  assert.equal(steps(4)(0.3), 0.25);
});

test('stagger: linear, center, range, grid, axis', () => {
  const s = stagger(100);
  assert.deepEqual([0, 1, 2, 3].map((i) => s(null, i, 4)), [0, 100, 200, 300]);
  const c = stagger(100, { from: 'center' });
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => c(null, i, 5)), [200, 100, 0, 100, 200]);
  const r = stagger([10, 20]);
  assert.deepEqual([0, 1, 2].map((i) => r(null, i, 3)), [10, 15, 20]);
  const g = stagger(10, { grid: [3, 3], from: 'center' });
  near(g(null, 4, 9), 0);
  near(g(null, 0, 9), 10 * Math.SQRT2);
  near(g(null, 1, 9), 10);
  const gi = stagger(10, { grid: [3, 3], from: 0 });
  near(gi(null, 8, 9), 10 * Math.sqrt(8));
  const ax = stagger(10, { grid: [3, 2], from: 'center', axis: 'x' });
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => ax(null, i, 6)), [0, 10, 20, 0, 10, 20]);
  const rv = stagger(100, { reversed: true });
  assert.deepEqual([0, 1, 2].map((i) => rv(null, i, 3)), [200, 100, 0]);
  const rnd = stagger(1, { from: 'random' });
  assert.deepEqual([0, 1, 2, 3].map((i) => rnd(null, i, 4)).sort(), [0, 1, 2, 3]);
});

test('animate: from/to, relative, function values, delay', () => {
  const a = { x: 0 }, b = { x: 10 };
  const tl = animate([a, b], { x: '+=10', y: [5, 15], duration: 100, delay: stagger(50), ease: 'linear', autoplay: false });
  assert.equal(tl.duration, 150);
  tl.seek(50);
  near(a.x, 5); near(b.x, 10); near(a.y, 10); near(b.y, 5);
  tl.seek(150);
  near(a.x, 10); near(b.x, 20);
});

test('keyframes chain from the previous value', () => {
  const o = { v: 0 };
  const tl = animate(o, { v: [{ to: 10, duration: 100 }, { to: 4, duration: 100 }], ease: 'linear' });
  tl.seek(150); near(o.v, 7);
  tl.seek(200); near(o.v, 4);
});

test('timeline positions: absolute, +=, -=, <, <<, labels, stagger', () => {
  const o = {};
  const tl = createTimeline({ defaults: { duration: 100, ease: 'linear' } })
    .add(o, { a: 1 })                // 0..100
    .add(o, { b: 1 }, '+=50')        // 150..250
    .add(o, { c: 1 }, '-=50')        // 200..300
    .label('L', '<<')                // 200
    .add(o, { d: 1 }, '<')           // 300..400
    .add(o, { e: 1 }, 'L+=10')       // 210..310
    .add(o, { f: 1 }, 20);           // 20..120
  const s = (p) => tl.groups.get(o).get(p)[0].start;
  assert.deepEqual(['a', 'b', 'c', 'd', 'e', 'f'].map(s), [0, 150, 200, 300, 210, 20]);
  assert.equal(tl.labels.L, 200);
  assert.equal(tl.duration, 400);
  const items = [{}, {}, {}];
  const t2 = createTimeline().add(o, { z: 1, duration: 100 }).add(items, { q: 1, duration: 10 }, stagger(30));
  assert.deepEqual(items.map((it) => t2.groups.get(it).get('q')[0].start), [100, 130, 160]);
});

test('seek is deterministic, forwards and backwards', () => {
  const objs = Array.from({ length: 6 }, () => ({ x: 0, s: 1 }));
  const tl = createTimeline({ loop: 2, alternate: true })
    .add(objs, { x: [{ to: 30 }, { to: -5, ease: 'outElastic' }], s: [1, 3], delay: stagger(40, { from: 'center' }), ease: spring({ bounce: 0.4 }) })
    .add(objs, { x: '+=4', duration: 300 }, '-=200');
  const snap = () => JSON.stringify(objs);
  const times = [0, 123, 777, 1500, tl.duration * 0.7, tl.duration];
  const first = times.map((t) => (tl.seek(t), snap()));
  const back = [...times].reverse().map((t) => (tl.seek(t), snap())).reverse();
  assert.deepEqual(first, back);
});

test('loop + alternate plays back and forth', () => {
  const o = { x: 0 };
  const tl = animate(o, { x: 10, duration: 100, ease: 'linear', loop: 1, alternate: true });
  assert.equal(tl.duration, 200);
  tl.seek(50); near(o.x, 5);
  tl.seek(100); near(o.x, 10);
  tl.seek(150); near(o.x, 5);
  tl.seek(200); near(o.x, 0);
  const inf = animate({ y: 0 }, { y: 1, duration: 100, loop: true });
  assert.equal(inf.duration, Infinity);
  inf.tick(250); assert.equal(inf.iteration, 2);
});

test('flattened loops inside a timeline', () => {
  const o = { x: 0 };
  const tl = createTimeline().add(o, { x: 10, duration: 100, ease: 'linear', loop: 1, alternate: true });
  assert.equal(tl.duration, 200);
  tl.seek(150); near(o.x, 5);
  tl.seek(200); near(o.x, 0);
});

test('surface: splat conserves ink, ramp renders', () => {
  const s = new Surface(4, 3);
  s.splat(1.25, 1.5, 1);
  near(s.ink.reduce((a, b) => a + b, 0), 1);
  s.text(0, 0, 'hi');
  const lines = s.toString().split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0].slice(0, 2), 'hi');
});


test('sample() reads any time without side effects; timers extend the timeline', () => {
  const o = { x: 0 };
  const tl = createTimeline().add(o, { x: 100, duration: 100, ease: 'linear' }).add([], { duration: 50 });
  assert.equal(tl.duration, 150);
  tl.seek(20);
  near(tl.sample(o, 'x', 70), 70);
  near(o.x, 20);
});

test('springState: velocity is the derivative of displacement, for every damping regime', () => {
  for (const bounce of [0.6, 0, -0.4]) {
    const p = springParams({ bounce, duration: 500 });
    for (const [x0, v0] of [[-1, 0], [3, -20], [0, 15]]) {
      near(springState(x0, v0, 0, p)[0], x0);
      for (const t of [0.01, 0.13, 0.4]) {
        const h = 1e-5, [, v] = springState(x0, v0, t, p);
        const fd = (springState(x0, v0, t + h, p)[0] - springState(x0, v0, t - h, p)[0]) / (2 * h);
        near(v, fd, 1e-3, `bounce ${bounce}: v ${v} vs ${fd}`);
      }
      assert.ok(Math.abs(springState(x0, v0, 5, p)[0]) < 1e-3, 'settles');
    }
  }
});

test('animatable retargets keep position and velocity continuous', () => {
  const o = { x: 0 };
  const a = createAnimatable(o, { x: { bounce: 0.4, duration: 400 } });
  a.to('x', 10);
  for (let i = 0; i < 5; i++) a.tick(16);
  const x = o.x, v = a.velocity('x');
  assert.ok(x > 0 && x < 10 && v > 0);
  a.to('x', -10);
  near(a.get('x'), x);
  near(a.velocity('x'), v);
  for (let i = 0; i < 200; i++) a.tick(16);
  near(o.x, -10, 1e-2);
  assert.ok(a.settled);
});

test('draggable: throw velocity picks the slot it projects toward, and settles there', () => {
  const o = { x: 10, y: 10 };
  const slots = [{ x: 10, y: 10 }, { x: 40, y: 10 }, { x: 70, y: 10 }];
  let settled = 0;
  const d = createDraggable(o, { snap: slots, aspect: 2, onSettle: () => settled++ });
  d.grab(10, 10, 0);
  for (let t = 16; t <= 96; t += 16) d.move(10 + t * 0.2, 10, t); // 200 cells/s to the right
  assert.ok(Math.abs(d.velocity.x - 200) < 1);
  d.release(100);
  assert.equal(d.snapIndex, 2, 'projected ~50 cells ahead, past the middle slot');
  for (let i = 0; i < 200; i++) d.tick(16);
  near(o.x, 70, 1e-2);
  assert.equal(settled, 1);
  // A drag that stops before release throws nothing: it snaps to whatever is nearest.
  d.grab(70, 10, 1000); d.move(45, 10, 1016); d.move(45, 10, 1032); d.release(1200);
  assert.equal(d.snapIndex, 1);
});
test('splitText: chars, words and lines with home positions', () => {
  const { chars, words, lines } = splitText('ab cd\nefg', { x: 10, y: 2, align: 'center', lineHeight: 2 });
  assert.equal(chars.length, 7);
  assert.deepEqual(words.map((w) => w.map((c) => c.char).join('')), ['ab', 'cd', 'efg']);
  assert.equal(lines[1].length, 3);
  assert.equal(chars[0].x0, 10 - 2); // 'ab cd' is 5 wide, centred on 10
  assert.equal(lines[1][0].y0, 4);
  const s = new Surface(20, 6);
  splitText('hi', { x: 3, y: 1 }).draw(s);
  assert.equal(s.toString().split('\n')[1].slice(3, 5), 'hi');
});

test('scrambleText: hidden, churning, then settled; same time gives same noise', () => {
  const sc = scrambleText('HELLO WORLD', { chars: '#', settle: 3, from: 'first', cursor: '' });
  sc.reveal = 0;
  assert.equal(sc.value(0).trim(), '');
  sc.reveal = 1;
  assert.equal(sc.value(123), 'HELLO WORLD');
  sc.reveal = 0.5;
  const v = sc.value(500);
  assert.ok(v.startsWith('HEL') && v.includes('#'), v);
  const noisy = scrambleText('ABCDEFGH', { chars: 'xyz', settle: 8 });
  noisy.reveal = 0.5;
  assert.equal(noisy.value(90), noisy.value(90));
});

test('paths: length-uniform sampling, drawable range, motion path', () => {
  const line = createPath([[0, 0], [10, 0], [10, 5]], { aspect: 2 }); // lengths 10 then 10
  near(line.length, 20);
  near(line.at(0.5).x, 10);
  near(line.at(0.75).y, 2.5);
  near(line.at(0.25).angle, 0);
  near(line.at(0.75).angle, 90);
  assert.equal(strokeChar(1, 0), '-');
  assert.equal(strokeChar(0, 1), '|');
  const circle = paths.circle(10, 10, 4, 2);
  assert.ok(circle.closed);
  near(circle.at(1.25).x, circle.at(0.25).x, 1e-9);
  const s = new Surface(20, 3);
  const d = createDrawable(createPath([[0, 1], [19, 1]], { aspect: 2 }), { pen: '' });
  d.end = 0.5;
  d.draw(s);
  const row = s.toString().split('\n')[1];
  assert.ok(row.startsWith('-'.repeat(9)) && row.endsWith(' '.repeat(9)), JSON.stringify(row));
  const m = createMotionPath(line);
  m.progress = 0.5;
  near(m.x, 10);
});

test('shapes: sdf signs, morph blends, createShape draws', () => {
  for (const [name, f] of Object.entries(sdf)) {
    assert.ok(f(name === 'ring' ? 7.5 : 0, name === 'heart' ? -1 : 0, 10) < 0, `${name} inside`);
    assert.ok(f(30, 30, 10) > 0, `${name} outside`);
  }
  near(morph(sdf.circle, sdf.box, 0)(3, 4, 10), sdf.circle(3, 4, 10));
  near(morph(sdf.circle, sdf.box, 1)(3, 4, 10), sdf.box(3, 4, 10));
  const shape = createShape({ shapes: ['circle', 'square'], x: 10, y: 5, size: 4 });
  shape.morph = 1.2;
  assert.equal(shape.name, 'square');
  const s = new Surface(20, 10, 2);
  shape.draw(s);
  assert.ok(s.ink[5 * 20 + 10] > 0.2 && s.ink[0] === 0);
  assert.throws(() => createShape({ shapes: ['blob'] }));
});

test('splitText src index and scrambleText newline passthrough', () => {
  const { chars } = splitText('ab\ncd');
  assert.deepEqual(chars.map((c) => c.src), [0, 1, 3, 4]);
  const sc = scrambleText('ab\ncd', { cursor: '' });
  sc.reveal = 0.5;
  assert.equal(sc.value(0)[2], '\n');
  sc.reveal = 1;
  assert.equal(sc.value(0), 'ab\ncd');
});

test('scene: units, targets, timeline entries, errors', () => {
  const sc = loadScene({
    nodes: [
      { id: 'box', type: 'rect', x: '25%', y: '50%', w: 0, h: '50%h' },
      { id: 't', type: 'text', text: 'hi there', x: '50%', y: 2, align: 'center', scramble: true },
      { id: 'blob', type: 'shape', x: '50%', y: '50%', size: '10%' },
      { id: 'ring', type: 'path', path: { type: 'circle', r: '40%' } },
      { id: 'dot', type: 'follower', path: 'ring' },
      { id: 'pop', type: 'particles', x: 10, y: 5 },
    ],
    timeline: [
      { target: 'box', w: '50%', duration: 1000, ease: 'linear' },
      { label: 'two' },
      { target: 't.chars', y: [-2, 0], delay: { stagger: 100 }, duration: 100, at: 'two' },
      { target: 't.words', x: { random: [-5, 5], seed: 2 }, duration: 100, at: 'two' },
      { target: ['blob', 'pop'], opacity: 0.5, set: true, at: 0 },
      { target: 'blob', size: '+=10%', ease: 'spring(.5, 400)', at: 'two' },
      { wait: 200 },
    ],
  }, { cols: 40, rows: 20, aspect: 2 });
  const box = sc.byId('box'), t = sc.byId('t'), blob = sc.byId('blob');
  assert.deepEqual([box.x, box.y, box.h], [10, 10, 10]);
  near(blob.size, 4); // 10% of the short side, min(40, 20 * 2) = 40
  assert.equal(t.reveal, 0, 'scramble starts hidden');
  sc.timeline.seek(500);
  near(box.w, 10);
  sc.timeline.seek(1000);
  assert.equal(sc.timeline.labels.two, 1000);
  near(t.parts.chars[0].y, -2); near(t.parts.chars[1].y, -2);
  sc.timeline.seek(1150);
  near(t.parts.chars[0].y, 0); assert.ok(t.parts.chars[1].y < 0, 'staggered');
  assert.ok(t.parts.words[0].x !== 0 && Math.abs(t.parts.words[0].x) <= 5);
  assert.equal(blob.opacity, 0.5);
  sc.timeline.seek(5000);
  near(blob.size, 8, 1e-3);
  assert.ok(sc.timeline.iterationDuration > 1300);

  const bad = (spec, re) => assert.throws(() => loadScene(spec, { cols: 10, rows: 10 }), re);
  bad({ nodes: [{ type: 'nope' }] }, /unknown type "nope"/);
  bad({ nodes: [{ id: 'a', type: 'rect' }, { id: 'a', type: 'rect' }] }, /duplicate id/);
  bad({ nodes: [], timeline: [{ target: 'x', y: 1 }] }, /timeline\[0\]: unknown node "x"/);
  bad({ nodes: [{ id: 't', type: 'text', text: 'a' }], timeline: [{ target: 't.foo', y: 1 }] }, /no part "foo"/);
  bad({ nodes: [{ id: 'a', type: 'rect', blend: 'glow' }] }, /unknown blend/);
  bad({ nodes: [{ id: 'a', type: 'rect', mask: 'm' }] }, /unknown node "m"/);
  bad({ nodes: [], timeline: [{ y: 1 }] }, /needs a "target"/);
});

test('scene: layers, masks and blend modes', () => {
  const draw = (nodes) => { const s = new Surface(10, 1, 2); loadScene({ nodes }, { cols: 10, rows: 1 }).draw(s); return s; };
  const full = { id: 'bg', type: 'rect', x: 0, y: 0, w: 10, h: 1, ink: 0.6 };
  const half = { type: 'rect', x: 0, y: 0, w: 5, h: 1, ink: 0.6 };
  // subcell coverage
  near(draw([{ type: 'rect', x: 0.5, y: 0, w: 1, h: 1 }]).ink[0], 0.5);
  // mask: only the masked half shows; inverted, the other half
  const masked = draw([{ id: 'm', ...half, ink: 1, visible: false }, { ...full, mask: 'm' }]);
  assert.deepEqual([masked.ink[0], masked.ink[9]].map((v) => +v.toFixed(2)), [0.6, 0]);
  const inv = draw([{ id: 'm', ...half, ink: 1, visible: false }, { ...full, mask: 'm', maskInvert: true }]);
  assert.deepEqual([inv.ink[0], inv.ink[9]].map((v) => +v.toFixed(2)), [0, 0.6]);
  // blends over a 0.6 background
  const over = (blend, ink = 0.6) => draw([full, { ...half, ink, id: 'top', blend }]).ink;
  near(over('add', 0.3)[0], 0.9, 1e-6); near(over('add', 0.3)[9], 0.6, 1e-6);
  near(over('subtract', 0.4)[0], 0.2, 1e-6);
  near(over('erase', 1)[0], 0); near(over('erase', 1)[9], 0.6, 1e-6);
  near(over('difference', 0.6)[0], 0); near(over('difference', 1)[0], 0.4, 1e-6);
  near(over('replace', 0.2)[0], 0.2, 1e-6);
  near(draw([full, { ...half, ink: 1, opacity: 0.5 }]).ink[0], 0.6, 1e-6, 'normal = max');
  // text glyphs: drawn normally, cancelled by difference with another glyph
  const txt = draw([{ type: 'text', text: 'ab' }, { type: 'text', text: 'x', blend: 'difference' }]);
  assert.deepEqual(txt.glyph.slice(0, 2), ['', 'b']);
});

test('scene: the intro scene loads (bigtext skipped in Node) and draws every phase', () => {
  const spec = JSON.parse(readFileSync(new URL('../scenes/intro.json', import.meta.url), 'utf8'));
  const sc = loadScene(spec, { cols: 80, rows: 30, aspect: 2 });
  const s = new Surface(80, 30, 2);
  for (const label of ['ring', 'blob', 'star', 'heart', 'out']) {
    sc.timeline.seek(sc.timeline.labels[label] + 300);
    s.clear(); sc.draw(s);
    assert.ok(s.toString().trim().length > 0, label);
  }
  assert.match(formatScene(spec), /^\{\n  "name": "intro",\n/);
  sc.timeline.seek(sc.timeline.labels.heart + 300);
  s.clear(); sc.draw(s);
  assert.ok(s.colored && s.color.some((c) => c.startsWith('hsl(')), 'blob hue is applied');
});

test('colour: composite tints with the node colour, glyph colours survive', () => {
  const s = new Surface(6, 1, 2);
  loadScene({ nodes: [
    { type: 'rect', x: 0, y: 0, w: 6, h: 1, ink: 0.5, color: '#ff0000' },
    { type: 'text', text: 'ab', x: 1, color: { hue: 120, sat: 100, light: 50 } },
    { type: 'rect', x: 5, y: 0, w: 1, h: 1, blend: 'erase' },
  ] }, { cols: 6, rows: 1 }).draw(s);
  assert.deepEqual(s.color.slice(0, 3), ['#ff0000', 'hsl(120 100% 50%)', 'hsl(120 100% 50%)']);
  assert.equal(s.ink[5], 0);
  s.clear();
  assert.ok(!s.colored && s.color.every((c) => c === ''));
});

test('render: text, colour runs, ANSI, HTML, SVG, record', () => {
  const s = new Surface(5, 2, 2);
  s.text(0, 0, 'a<b');
  s.put(4, 1, '#', '#00ff00');
  s.max(0, 1, 1);
  const f = frameOf(s, ' .:-=+*#%@');
  assert.equal(toText(f), s.toString(' .:-=+*#%@'));
  assert.deepEqual(f.lines[1].map((r) => [r.text, r.color]), [['@   ', ''], ['#', '#00ff00']]);
  assert.equal(toHTML(f), 'a&lt;b  \n@   <span style="color:#00ff00">#</span>');
  assert.ok(toANSI(f).includes('\x1b[38;2;0;255;0m#'));
  assert.ok(toANSI(f, { color: '256' }).includes('\x1b[38;5;46m#'));
  assert.equal(toANSI(f, { color: false }), toText(f));
  assert.deepEqual(parseColor('hsl(0 100% 50%)'), [255, 0, 0]);
  assert.deepEqual(parseColor('#abc'), [170, 187, 204]);
  assert.deepEqual(parseColor('rgb(1, 2, 3)'), [1, 2, 3]);
  assert.equal(parseColor('nonsense'), null);
  const svg = toSVG(f);
  assert.ok(svg.startsWith('<svg') && svg.includes('a&lt;b') && svg.includes('fill="#00ff00"'));
  const anim = toAnimatedSVG([f, f, frameOf(new Surface(5, 2))], { fps: 10 });
  assert.equal((anim.match(/<g class="f\d+"/g) || []).length, 2, 'identical frames merge');
  assert.ok(anim.includes('0.300s'));
  const tl = createTimeline().add({ x: 0 }, { x: 1, duration: 1000 });
  assert.equal(record({ timeline: tl, draw() {} }, new Surface(2, 2), { fps: 12 }).length, 12);
});

// A small independent GIF reader: parse the blocks and undo the LZW, to check the encoder.
function readGIF(bytes) {
  let p = 6;
  const w = bytes[p] | (bytes[p + 1] << 8), h = bytes[p + 2] | (bytes[p + 3] << 8), packed = bytes[p + 4];
  p += 7 + 3 * (1 << ((packed & 7) + 1));
  const frames = [];
  let loop = false;
  while (bytes[p] !== 0x3b) {
    if (bytes[p] === 0x21) {
      if (bytes[p + 1] === 0xff) loop = true;
      p += 2;
      while (bytes[p]) p += bytes[p] + 1;
      p++;
    } else if (bytes[p] === 0x2c) {
      p += 10;
      const minCode = bytes[p++], data = [];
      while (bytes[p]) { data.push(...bytes.subarray(p + 1, p + 1 + bytes[p])); p += bytes[p] + 1; }
      p++;
      frames.push(unlzw(data, minCode));
    } else throw new Error(`bad block 0x${bytes[p].toString(16)} at ${p}`);
  }
  return { w, h, frames, loop };
}
function unlzw(bytes, minCode) {
  const clear = 1 << minCode, eoi = clear + 1, out = [];
  let size, next, dict, prev = null, pos = 0, acc = 0, nb = 0;
  const reset = () => { dict = []; for (let i = 0; i < clear; i++) dict[i] = [i]; next = eoi + 1; size = minCode + 1; };
  reset();
  for (;;) {
    while (nb < size) { acc |= bytes[pos++] << nb; nb += 8; }
    const c = acc & ((1 << size) - 1); acc >>>= size; nb -= size;
    if (c === clear) { reset(); prev = null; continue; }
    if (c === eoi) break;
    const entry = c < next && dict[c] ? dict[c] : c === next && prev ? [...prev, prev[0]] : null;
    if (!entry) throw new Error(`bad code ${c} (next ${next}, size ${size})`);
    for (const v of entry) out.push(v);
    if (prev && next < 4096) dict[next++] = [...prev, entry[0]];
    if (next === 1 << size && size < 12) size++;
    prev = entry;
  }
  return out;
}

test('gif: encoder round-trips through an independent decoder', () => {
  const W = 400, H = 300;
  const noisy = new Uint8Array(W * H).map((_, i) => Math.floor(utils.hash(i, 3) * 3) * ((i >> 5) & 1)); // forces dictionary resets
  const rich = new Uint8Array(W * H).map((_, i) => Math.floor(utils.hash(i, 9) * 200));
  const flat = new Uint8Array(W * H).fill(2);
  for (const [palette, frames] of [[[[0, 0, 0], [255, 255, 255], [9, 9, 9]], [noisy, flat]], [Array.from({ length: 200 }, (_, k) => [k, k, k]), [rich]]]) {
    const gif = encodeGIF({ width: W, height: H, palette, frames, delays: [5, 7] });
    assert.equal(String.fromCharCode(...gif.subarray(0, 6)), 'GIF89a');
    const back = readGIF(gif);
    assert.deepEqual([back.w, back.h, back.frames.length, back.loop], [W, H, frames.length, true]);
    back.frames.forEach((px, k) => assert.ok(px.length === W * H && px.every((v, i) => v === frames[k][i]), `frame ${k} differs`));
  }
});

test('bitmap font: big letters without a canvas', async () => {
  const { bitmapText } = await import('../lib/bitmap-font.js');
  const { rasterWord } = await import('../lib/raster.js');
  const t = bitmapText('T', 7, 1);
  assert.deepEqual([t.w, t.h], [5, 7]);
  assert.deepEqual([...t.mask.subarray(0, 5)], [1, 1, 1, 1, 1]);
  assert.equal(t.mask[5 + 0], 0);
  assert.equal(t.mask[5 + 2], 1);
  const word = rasterWord('HI', { rows: 8, maxWidth: 200, aspect: 2 });
  assert.equal(word.letters.length, 2);
  assert.ok(word.letters.every((l) => l.h === 8 && l.mask.some((v) => v > 0.9)));
});

test('cli: list and export run', async () => {
  const { execFileSync } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const cli = new URL('../cli.mjs', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
  assert.match(execFileSync('node', [cli, 'list'], { encoding: 'utf8' }), /scene\s+Scene from JSON/);
  const out = `${tmpdir()}/motion-cli-test.svg`;
  execFileSync('node', [cli, 'export', 'morph', out, '--cols', '40', '--rows', '14', '--fps', '4']);
  assert.ok(readFileSync(out, 'utf8').startsWith('<svg'));
  assert.throws(() => execFileSync('node', [cli, 'export', 'nope', out], { stdio: 'pipe' }));
});

test('scene hooks: entry spans, bounds, hit testing, schema', async () => {
  const { NODE_SCHEMA, NODE_TYPES } = await import('../lib/scene.js');
  const sc = loadScene({ nodes: [
    { id: 'a', type: 'rect', x: 2, y: 1, w: 3, h: 2 },
    { id: 'b', type: 'text', text: 'hi', x: 3, y: 2 },
    { id: 'm', type: 'rect', x: 0, y: 0, w: 10, h: 5, visible: false },
  ], timeline: [
    { label: 'go', at: 100 },
    { target: 'a', x: 4, duration: 300, at: 'go' },
    { wait: 50 },
    { target: 'b', x: 1, set: true, at: '<<' },
  ] }, { cols: 10, rows: 5 });
  assert.deepEqual(sc.entries, [
    { kind: 'label', start: 100, end: 100 }, { kind: 'tween', start: 100, end: 400 },
    { kind: 'wait', start: 400, end: 450 }, { kind: 'set', start: 400, end: 400 },
  ]);
  const s = new Surface(10, 5, 2);
  sc.draw(s);
  assert.deepEqual(sc.bounds('a'), { x0: 2, y0: 1, x1: 5, y1: 3 });
  assert.equal(sc.hitTest(3, 2, { radius: 0 }).id, 'b', 'topmost wins');
  assert.equal(sc.hitTest(2, 1, { radius: 0 }).id, 'a');
  assert.equal(sc.hitTest(9, 4, { radius: 0 }), null, 'hidden nodes are skipped');
  assert.equal(sc.hitTest(9, 4, { radius: 0, hidden: true }).id, 'm');
  assert.equal(sc.hitTest(0, 0, { radius: 2 }).id, 'a', 'nearest within the radius');
  for (const t of NODE_TYPES) {
    assert.ok(NODE_SCHEMA[t].animatable.includes('opacity'), t);
    loadScene({ nodes: [{ type: t, ...NODE_SCHEMA[t].template }] }, { cols: 40, rows: 20 }).draw(new Surface(40, 20));
  }
});

test('scene editing: units, rename, delete, move, history', async () => {
  const E = await import('../lib/scene-edit.js');
  const size = { cols: 100, rows: 40, aspect: 2 };
  assert.equal(E.toCells('x', '50%', size), 50);
  assert.equal(E.fromCells('x', 60, '50%', size), '60%');
  assert.equal(E.fromCells('y', 10, '44%', size), '25%');
  assert.equal(E.fromCells('size', 16, '20%s', size), '20%s');
  assert.equal(E.fromCells('x', 12.345, 3, size), 12.3);

  const spec = JSON.parse(readFileSync(new URL('../scenes/intro.json', import.meta.url), 'utf8'));
  const before = JSON.stringify(spec);
  const r = E.renameNode(spec, 'ring', 'halo');
  assert.equal(JSON.stringify(spec), before, 'inputs are never changed');
  assert.equal(r.nodes.find((n) => n.id === 'comet').path, 'halo');
  assert.ok(r.timeline.some((e) => e.target === 'halo'));
  assert.throws(() => E.renameNode(spec, 'ring', 'blob'), /already/);
  const t = E.renameNode(spec, 'title', 'logo');
  assert.ok(t.timeline.some((e) => e.target === 'logo.letters'));
  loadScene(t, size);

  const d = E.deleteNode(E.deleteNode(E.deleteNode(spec, 'ring'), 'wipe'), 'title');
  assert.deepEqual(d.nodes.find((n) => n.id === 'comet').path, spec.nodes[0].path, 'follower keeps a copy of the path');
  assert.ok(!d.timeline.some((e) => ['ring', 'wipe'].includes(e.target) || String(e.target).startsWith('title')));
  loadScene(d, size);
  const arr = E.deleteNode({ nodes: [{ id: 'a', type: 'rect' }, { id: 'b', type: 'rect' }], timeline: [{ target: ['a', 'b'], x: 1 }] }, 'a');
  assert.equal(arr.timeline[0].target, 'b');

  const m = E.moveNode(spec, 'blob', 10, -4, size);
  const blob = m.nodes.find((n) => n.id === 'blob');
  assert.deepEqual([blob.x, blob.y], ['60%', '34%']);
  assert.deepEqual([E.moveNode(spec, 'ring', 5, 0, size).nodes[0].path.x], ['55%']);
  assert.deepEqual(E.moveNode({ nodes: [{ id: 'p', type: 'path', path: { type: 'points', points: [[1, 1], ['10%', 2]] } }] }, 'p', 1, 1, size).nodes[0].path.points, [[2, 2], ['11%', 3]]);

  const [added, id] = E.addNode(spec, 'shape');
  assert.equal(id, 'shape');
  assert.equal(E.addNode(added, 'shape')[1], 'shape2');
  assert.deepEqual([...E.animatedProps(spec, 'blob')].sort(), ['hue', 'morph', 'rotate', 'scale', 'size']);
  assert.deepEqual(E.entriesFor(spec, 'title'), [8, 15]);
  assert.equal(E.animatedProps(spec, 'title').size, 0, 'tweens on parts do not animate the node');
  assert.equal(E.setNodeProp(spec, 'ring', 'path.r', '20%').nodes[0].path.r, '20%');
  assert.equal(E.setNodeProp(spec, 'ring', 'color', undefined).nodes[0].color, undefined);

  const h = new E.History({ v: 0 });
  h.push({ v: 1 }, 'drag'); h.push({ v: 2 }, 'drag'); h.push({ v: 3 });
  assert.deepEqual(h.undo(), { v: 2 });
  assert.deepEqual(h.undo(), { v: 0 }, 'the drag merged into one step');
  assert.deepEqual(h.redo(), { v: 2 });
  h.push({ v: 9 });
  assert.ok(!h.canRedo);
  assert.ok(E.embedSnippet({ n: '</script>' }).includes('<\\/script>'));
});

// ---- simulations ------------------------------------------------------------------------------

test('simulation: same state cold, forwards and backwards through checkpoints', async () => {
  const { createSimulation, rippleModel } = await import('../lib/sim.js');
  const m = rippleModel({ cols: 40, rows: 16, drops: [{ at: 100, x: 20, y: 8 }] });
  const P = (k) => ({ x: 10, y: 8, amplitude: 1, frequency: 2, rain: 3, strength: 1, damping: 0.3 })[k];
  const make = () => createSimulation({ dt: m.dt, every: 10, maxCheckpoints: 6, init: () => m.init(P), step: (s, i, dt) => m.step(s, i, dt, P) });
  const cold = make().stateAt(2000).c.slice();
  const fwd = make(); fwd.stateAt(500); assert.deepEqual(fwd.stateAt(2000).c, cold);
  const back = make(); back.stateAt(3000); assert.deepEqual(back.stateAt(2000).c, cold, 'restored from a checkpoint');
  assert.ok(back.checkpoints <= 6, 'checkpoints are thinned');
  assert.ok(cold.some((v) => v !== 0));
});

test('sim nodes: scrub both ways, tweens only act from their time, collide, length', () => {
  const size = { cols: 60, rows: 24, aspect: 2 };
  const frame = (sc, t) => { sc.timeline.seek(t); return toText(frameOf(sc.draw(new Surface(size.cols, size.rows, size.aspect)))); };
  const spec = { nodes: [{ id: 'floor', type: 'rect', x: 0, y: 18, w: 60, h: 2, visible: false },
    { id: 'sand', type: 'sand', x: 30, y: 1, rate: 200, duration: 5000, collide: ['floor'] }],
    timeline: [{ target: 'sand', x: 10, duration: 500, at: 3000 }] };
  const a = loadScene(spec, size);
  assert.equal(a.timeline.duration, 5000, 'a sim keeps the timeline running');
  const f4 = frame(a, 4000);
  frame(a, 1000);
  assert.equal(frame(a, 4000), f4, 'back then forward again');
  assert.equal(frame(loadScene(spec, size), 4000), f4, 'same as cold');
  const still = { ...spec, timeline: [] };
  assert.equal(frame(loadScene(still, size), 2900), frame(a, 2900), 'a tween at 3 s changes nothing before 3 s');
  assert.notEqual(frame(loadScene(still, size), 4000), f4);
  const rows = f4.split('\n');
  assert.ok(rows[17].trim().length > 0 && rows.slice(18).every((r) => !r.trim()), 'sand piles on the hidden floor');
  const only = loadScene({ nodes: [{ id: 'f', type: 'flock' }] }, size);
  assert.equal(only.timeline.duration, 8000);
  assert.notEqual(frame(only, 0), frame(only, 1000), 'a scene with only a sim moves');
  assert.throws(() => loadScene({ nodes: [{ id: 'a', type: 'flock' }, { id: 'b', type: 'sand', collide: ['a'] }] }, size), /another simulation/);
  assert.throws(() => loadScene({ nodes: [{ id: 'b', type: 'sand', collide: ['nope'] }] }, size), /unknown node "nope"/);
});

test('scene editing keeps collide lists in step', async () => {
  const E = await import('../lib/scene-edit.js');
  const size = { cols: 60, rows: 24, aspect: 2 };
  const spec = { nodes: [{ id: 'w', type: 'rect', w: 5, h: 5 }, { id: 'v', type: 'rect' }, { id: 's', type: 'sand', collide: ['w', 'v'] }] };
  const r = E.renameNode(spec, 'w', 'wall');
  assert.deepEqual(r.nodes[2].collide, ['wall', 'v']);
  loadScene(r, size);
  const d = E.deleteNode(E.deleteNode(r, 'wall'), 'v');
  assert.equal(d.nodes[0].collide, undefined);
  loadScene(d, size);
  for (const t of ['sand', 'ripple', 'cloth', 'flock']) {
    const [s, id] = E.addNode({}, t);
    const sc = loadScene(s, size);
    sc.timeline.seek(1500);
    assert.ok(toText(frameOf(sc.draw(new Surface(size.cols, size.rows, size.aspect)))).trim(), `${t} template draws`);
    const moved = E.moveNode(s, id, 3, 1, size).nodes[0];
    assert.notEqual(moved.x, s.nodes[0].x, `${t} moves by x`);
  }
});

// ---- stage 6: clips, bindings, loaders ------------------------------------------------------

const star = { nodes: [{ id: 'star', type: 'shape', shapes: ['star'], x: '50%', y: '50%', size: '30%' }],
  timeline: [{ target: 'star', rotate: 360, x: ['30%', '70%'], duration: 2000, ease: 'inOutQuad' }] };
const shot = (sc, t, c = 40, r = 16) => { sc.timeline.seek(t); return toText(frameOf(sc.draw(new Surface(c, r, 2)))); };

test('clips: parent time start + X shows the scene at X * speed, and extend the parent', async () => {
  const size = { cols: 40, rows: 16, aspect: 2 };
  const alone = loadScene(star, size);
  const parent = loadScene({ nodes: [{ id: 'c', type: 'clip', scene: 'star.json', start: 500, speed: 2 }], timeline: [] }, size, { includes: { 'star.json': star } });
  assert.equal(parent.timeline.duration, 500 + 2000 / 2, 'the clip lengthens its parent');
  for (const x of [0, 200, 640, 999]) assert.equal(shot(parent, 500 + x), shot(alone, x * 2), `at ${x}`);
  assert.equal(shot(parent, 100).trim(), '', 'nothing before the clip starts');
  const held = loadScene({ nodes: [{ id: 'c', type: 'clip', scene: star, start: 500, hold: true }, { id: 'd', type: 'rect', x: -9, y: 0, w: 1, h: 1 }],
    timeline: [{ target: 'd', x: -8, duration: 5000 }] }, size);
  assert.equal(shot(held, 4000), shot(alone, 2000), 'hold keeps the last frame');
  // collectIncludes walks nested clips by name and stops at cycles.
  const files = { 'a.json': { nodes: [{ id: 'b', type: 'clip', scene: 'b.json' }] }, 'b.json': { nodes: [{ id: 'a', type: 'clip', scene: 'a.json' }] } };
  const inc = await collectIncludes({ nodes: [{ id: 'x', type: 'clip', scene: 'a.json' }] }, async (n) => files[n]);
  assert.deepEqual(Object.keys(inc).sort(), ['a.json', 'b.json']);
  assert.throws(() => loadScene({ nodes: [{ id: 'x', type: 'clip', scene: 'a.json', duration: 100 }] }, size, { includes: inc }), /includes itself/);
  assert.throws(() => loadScene({ nodes: [{ id: 'x', type: 'clip', scene: 'gone.json' }] }, size), /isn't loaded/);
  assert.throws(() => loadScene({ nodes: [{ id: 'x', type: 'clip', scene: { loop: true, ...star } }] }, size), /needs a "duration"/);
});

test('bindings: set, add, mul from inputs, restored after drawing, with clear errors', () => {
  const size = { cols: 40, rows: 16, aspect: 2 };
  const spec = { inputs: { a: 0, b: 0.5 }, nodes: [
    { id: 'r', type: 'rect', x: 2, y: 2, w: 4, h: 2, bind: { w: { input: 'a', range: [0, '50%'] }, x: { input: 'b', range: [0, 10], mode: 'add' } } },
  ], timeline: [] };
  const shapeSpec = { inputs: { a: 0 }, nodes: [{ id: 's', type: 'shape', x: '50%', y: '50%', size: '20%', bind: { scale: { input: 'a', range: [1, 3], mode: 'mul' } } }], timeline: [] };
  const sc = loadScene(spec, size), r = sc.byId('r'), sh = loadScene(shapeSpec, size), s = sh.byId('s');
  // Row 2 shows the rect: where it starts (x) and how wide it is (w).
  const row = () => toText(frameOf(sc.draw(new Surface(40, 16, 2)))).split('\n')[2];
  const span = (line) => { const m = /\S+/.exec(line); return m ? [m.index, m[0].length] : [null, 0]; };
  assert.deepEqual(span(row()), [null, 0], 'a = 0 sets w to 0');
  sc.inputs.a = 1;
  assert.deepEqual(span(row()), [7, 20], 'a = 1 sets w to 50%; b = 0.5 adds 5 to x');
  sc.inputs.b = 0;
  assert.deepEqual(span(row()), [2, 20], 'add with 0 leaves x alone');
  assert.deepEqual([r.w, r.x, s.scale], [4, 2, 1], 'the authored values are back after drawing');
  const ink = () => toText(frameOf(sh.draw(new Surface(40, 16, 2)))).replace(/\s/g, '').length;
  const small = ink();
  sh.inputs.a = 1;
  const big = ink();
  assert.equal(s.scale, 1, 'scale restored');
  assert.ok(big > small, 'mul scales the shape up');
  const bad = (bind, type = 'rect', extra = {}) => () => loadScene({ inputs: { a: 0 }, nodes: [{ id: 'n', type, ...extra, bind }], timeline: [] }, size);
  assert.throws(bad({ w: { input: 'nope', range: [0, 1] } }), /nope/);
  assert.throws(bad({ w: { input: 'a', range: [0, 1], mode: 'pow' } }), /mode/);
  assert.throws(bad({ rate: { input: 'a', range: [0, 1] } }, 'sand', { duration: 1000 }), /opacity/);
});

test('loaders: frame builder and the non-terminal fallback', async () => {
  const { LOADERS, loaderFrame, createLoader } = await import('../lib/loader.js');
  for (const [name, p] of Object.entries(LOADERS)) {
    const sc = loadScene(p.spec, { cols: p.cols, rows: p.rows, aspect: 2 }), surf = new Surface(p.cols, p.rows, 2);
    const lines = loaderFrame(sc, surf, { time: 300, label: 'busy', progress: 0.42, color: false });
    assert.equal(lines.length, p.rows, name);
    assert.ok(lines.at(-1).endsWith(' 42% busy'), `${name}: ${lines.at(-1)}`);
    assert.ok(lines.join('').trim().length > 'busy'.length + 3, `${name} draws something`);
  }
  const bar = LOADERS.bar, sc = loadScene(bar.spec, { cols: 30, rows: 1, aspect: 2 }), surf = new Surface(30, 1, 2);
  const filled = (p) => (loaderFrame(sc, surf, { time: p * sc.timeline.iterationDuration, color: false })[0].match(/#/g) ?? []).length;
  assert.ok(filled(0.2) < filled(0.5) && filled(0.5) < filled(0.9), 'the bar fills with progress');
  let out = '';
  const stream = { isTTY: false, write: (s) => { out += s; } };
  const ld = createLoader('pour', { stream, label: 'copying', signals: false });
  ld.progress(0.5);
  ld.label('almost');
  ld.done('copied 3 files');
  assert.equal(out, '+ copied 3 files\n', 'not a terminal: only the final line');
  out = '';
  createLoader('dots', { stream, signals: false }).fail('broke');
  assert.equal(out, 'x broke\n');
  // A terminal gets frames drawn in place, then the final line, with the cursor shown again.
  out = '';
  const tty = { isTTY: true, columns: 20, write: (s) => { out += s; } };
  const live = createLoader('comet', { stream: tty, signals: false, color: false });
  live.progress(0.3);
  live.done('ok');
  assert.ok(out.startsWith('\x1b[?25l') && out.endsWith('+ ok\n\x1b[0m\x1b[?25h'), JSON.stringify(out.slice(-30)));
  assert.ok(!out.includes('\x1b[0A'), 'never ESC[0A (it moves up a line)');
  for (const line of out.split(/\x1b\[2K/).slice(1)) assert.ok(line.replace(/\x1b\[[0-9;?]*[A-Za-z]|\r|\n.*/gs, '').length <= 19, 'cut to the width');
});

test('3d: shapes share one grid, morph by blending, and the z-buffer keeps the nearest point', async () => {
  const { sampleShapes, blendShapes, renderPoints, SHAPE_NAMES, identity } = await import('../lib/3d.js');
  const shapes = sampleShapes(SHAPE_NAMES, 40, 12);
  for (const s of shapes) assert.equal(s.pos.length, 40 * 12 * 3, 'same point count');
  const [torus, sphere, cube] = shapes;
  for (let k = 0; k < sphere.pos.length; k += 3) {
    near(Math.hypot(sphere.pos[k], sphere.pos[k + 1], sphere.pos[k + 2]), 0.9, 1e-5);
    near(Math.max(...[0, 1, 2].map((e) => Math.abs(cube.pos[k + e]))), 0.68, 1e-5, 'on the cube');
    near(Math.hypot(torus.nrm[k], torus.nrm[k + 1], torus.nrm[k + 2]), 1, 1e-5);
  }
  const b = blendShapes(shapes, [0, 0, 1, 0]);
  assert.deepEqual([...b.pos], [...cube.pos], 'a one-hot blend is that shape');
  const half = blendShapes(shapes, [0.5, 0.5, 0, 0]);
  near(half.pos[30], (torus.pos[30] + sphere.pos[30]) / 2, 1e-6);

  // Two points on the same cell: the nearer one (z = -1) wins, and it faces the light.
  const s = new Surface(9, 5, 2);
  const cloud = { pos: Float32Array.of(0, 0, 1, 0, 0, -1), nrm: Float32Array.of(0, 0, 1, 0, 0, -1) };
  const { depth, lum } = renderPoints(s, cloud, { rot: identity(), cx: 4, cy: 2, scale: 1, light: [0, 0, -1], ambient: 0, shine: 0 });
  const c = 2 * 9 + 4;
  near(depth[c], 3, 1e-6, 'nearest depth');
  near(lum[c], 0.75, 1e-6, 'lit head-on');
  assert.equal(s.ink.filter((v) => v > 0).length, 1, 'one cell drawn');
});

test('3d orbit: fling keeps it turning and settles to the idle spin; holding still stops it', async () => {
  const { createOrbit } = await import('../lib/3d.js');
  const o = createOrbit({ idle: 0.0002, friction: 500 });
  o.grab(10, 10, 0);
  for (let k = 1; k <= 5; k++) { o.move(10 + 3 * k, 10, 16 * k); o.tick(16); }
  assert.ok(o.vx > 0.005, `measured a throw (${o.vx})`);
  o.release();
  const before = o.rot.slice();
  o.tick(16);
  assert.notDeepEqual(o.rot, before, 'keeps turning after release');
  for (let k = 0; k < 400; k++) o.tick(16);
  near(o.vx, 0.0002, 1e-5, 'back to the idle spin');
  near(o.vy, 0, 1e-6);
  const r = o.rot; near(r[0] * r[0] + r[1] * r[1] + r[2] * r[2], 1, 1e-9, 'still a rotation');
  // Grabbed and held still: the throw fades, so letting go doesn't fling it.
  o.grab(0, 0, 10000); o.move(5, 0, 10016);
  for (let k = 0; k < 20; k++) o.tick(16);
  assert.ok(Math.abs(o.vx) < 1e-4, `held still: ${o.vx}`);
});
