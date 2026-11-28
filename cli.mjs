#!/usr/bin/env node
// ascii/motion in the terminal: play any demo or scene file with ANSI colour, or export one.
//
//   node motion/cli.mjs list
//   node motion/cli.mjs play <demo-id | scene.json> [--cols N] [--rows N] [--fps 30] [--color truecolor|256|none] [--speed 1]
//   node motion/cli.mjs export <demo-id | scene.json> <out.svg | out.txt | out.ans | out.html>
//                      [--cols 80] [--rows 30] [--fps 15] [--duration ms] [--start ms] [--at ms]
//
//   node motion/cli.mjs loader [dots | bar | comet | pour | scene.json] [--run "command"] [--progress] [--label text]
//
// loader draws a small scene in place while a command runs (its latest output line is the label),
// or, without --run, while a pretend task counts down (--progress shows it filling instead of looping).
//
// export writes an animated SVG (.svg), every frame as plain text separated by form feeds
// (.txt), ANSI frames for `cat` (.ans), or one coloured HTML still (.html). --at exports a single
// frame instead of an animation.
import { readFile, writeFile } from 'node:fs/promises';
import { Surface } from './lib/surface.js';
import { loadScene, collectIncludes } from './lib/scene.js';
import { dirname, join } from 'node:path';
import { createLoader, LOADERS } from './lib/loader.js';
import { spawn } from 'node:child_process';
import { frameOf, toANSI, toText, toHTML, toSVG, toAnimatedSVG, record } from './lib/render.js';

const [cmd, what, ...rest] = process.argv.slice(2);
const args = { _: [] };
for (let k = 0; k < rest.length; k++) {
  if (rest[k].startsWith('--')) args[rest[k].slice(2)] = rest[k + 1]?.startsWith('--') || rest[k + 1] === undefined ? true : rest[++k];
  else args._.push(rest[k]);
}
const num = (k, d) => (args[k] === undefined ? d : Number(args[k]));

async function demos() { return (await import('./demos/index.js')).default; }

/** A demo id or a scene file -> { title, build(size) }. */
async function source(name) {
  if (!name) throw new Error('name a demo id or a scene .json file (see: list)');
  if (name.endsWith('.json')) {
    const spec = JSON.parse(await readFile(name, 'utf8'));
    const includes = await collectIncludes(spec, async (n) => JSON.parse(await readFile(join(dirname(name), n), 'utf8')));
    return { title: spec.name ?? name, build: (size) => { const sc = loadScene(spec, size, { includes }); return { timeline: sc.timeline, ramp: sc.ramp, draw: (s) => sc.draw(s) }; } };
  }
  const d = (await demos()).find((x) => x.id === name);
  if (!d) throw new Error(`no demo "${name}" (see: list)`);
  return d;
}

async function list() {
  for (const d of await demos()) console.log(`${d.id.padEnd(18)} ${d.title}`);
  console.log('\nor any scene file, e.g. motion/scenes/intro.json');
}

async function play(name) {
  const src = await source(name);
  const out = process.stdout;
  const size = () => ({ cols: num('cols', Math.min(160, (out.columns || 80))), rows: num('rows', Math.max(10, (out.rows || 24) - 1)), aspect: 2 });
  let sz = size(), inst = src.build(sz), surface = new Surface(sz.cols, sz.rows, 2);
  const color = args.color === 'none' ? false : args.color ?? (process.env.COLORTERM?.match(/truecolor|24bit/) ? 'truecolor' : '256');
  const speed = num('speed', 1), fps = num('fps', 30);
  let paused = false;

  out.write('\x1b[?1049h\x1b[?25l'); // alternate screen, hide cursor
  const quit = () => { clearInterval(timer); out.write('\x1b[0m\x1b[?25h\x1b[?1049l'); process.exit(0); };
  process.on('SIGINT', quit);
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', (b) => {
      const k = b.toString();
      if (k === 'q' || k === '\x03' || k === '\x1b') quit();
      else if (k === ' ') paused = !paused;
      else if (k === 'r') inst.timeline.seek(0);
    });
  }
  out.on('resize', () => { sz = size(); inst = src.build(sz); surface = new Surface(sz.cols, sz.rows, 2); out.write('\x1b[2J'); });

  let last = performance.now();
  inst.timeline.seek(0);
  const timer = setInterval(() => {
    const now = performance.now(), dt = (now - last) * speed;
    last = now;
    if (!paused) { inst.timeline.tick(dt); inst.tick?.(dt, now); }
    surface.clear();
    inst.draw(surface, inst.timeline);
    const t = Math.round(inst.timeline.currentTime);
    out.write(`\x1b[H${toANSI(frameOf(surface, inst.ramp ?? surface.ramp), { color })}\n\x1b[2m${src.title}  ${t} ms  space pause · r restart · q quit\x1b[0m\x1b[K`);
  }, 1000 / fps);
}

async function exportTo(name, file) {
  if (!file) throw new Error('export needs an output file (.svg, .txt, .ans, .html)');
  const src = await source(name);
  const size = { cols: num('cols', 80), rows: num('rows', 30), aspect: 2 };
  const inst = src.build(size), surface = new Surface(size.cols, size.rows, 2);
  const ext = file.split('.').pop().toLowerCase();
  let frames;
  if (args.at !== undefined) frames = record(inst, surface, { fps: 1, duration: 1, start: num('at', 0) });
  else frames = record(inst, surface, { fps: num('fps', 15), duration: args.duration && num('duration'), start: num('start', 0) });
  let data;
  if (ext === 'svg') data = frames.length === 1 ? toSVG(frames[0]) : toAnimatedSVG(frames, { fps: num('fps', 15) });
  else if (ext === 'txt') data = frames.map((f) => toText(f)).join('\n\f\n');
  else if (ext === 'ans') data = frames.map((f) => `\x1b[H${toANSI(f)}`).join('');
  else if (ext === 'html') data = `<pre style="background:#0d0e0f;color:#d8d4c8;font:14px/1.1 monospace;padding:12px">${toHTML(frames[0])}</pre>\n`;
  else throw new Error(`unknown export format ".${ext}" (svg, txt, ans, html)`);
  await writeFile(file, data);
  console.log(`${file}: ${frames.length} frame${frames.length > 1 ? 's' : ''}, ${size.cols}x${size.rows}, ${(data.length / 1024).toFixed(0)} KB`);
}

async function loader(name = 'dots') {
  let what = name;
  if (name.endsWith('.json')) {
    const spec = JSON.parse(await readFile(name, 'utf8'));
    what = { spec, cols: num('cols', 24), rows: num('rows', 3) };
  } else if (!LOADERS[name]) throw new Error(`no loader "${name}" (${Object.keys(LOADERS).join(', ')}, or a scene .json)`);
  const opts = { label: args.label ?? (args.run ? args.run : 'working'), ...(args.cols ? { cols: num('cols') } : {}), ...(args.rows ? { rows: num('rows') } : {}) };
  if (args.color === 'none') opts.color = false;
  const ld = createLoader(what, opts);

  if (typeof args.run === 'string') {
    // Run the command in a shell; its output becomes the label, and is printed in full if it fails.
    const child = spawn(args.run, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    const take = (b) => {
      log += b;
      const line = log.split(/\r?\n|\r/).map((l) => l.trim()).filter(Boolean).pop();
      if (line) ld.label(line.length > 50 ? line.slice(0, 49) + '…' : line);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const t0 = performance.now();
    const code = await new Promise((res) => child.on('close', res));
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    if (code === 0) ld.done(`${args.run} (${secs}s)`);
    else { ld.fail(`${args.run} exited with ${code} (${secs}s)`); process.stdout.write(log); process.exitCode = code ?? 1; }
    return;
  }

  // A pretend task: a few steps, with progress if asked for.
  const steps = ['resolving', 'fetching', 'unpacking', 'linking', 'building'];
  const total = num('seconds', 5) * 1000, t0 = performance.now();
  await new Promise((res) => {
    const iv = setInterval(() => {
      const p = Math.min(1, (performance.now() - t0) / total);
      ld.label(steps[Math.min(steps.length - 1, Math.floor(p * steps.length))]);
      if (args.progress) ld.progress(p);
      if (p >= 1) { clearInterval(iv); res(); }
    }, 50);
  });
  ld.done(`done in ${(total / 1000).toFixed(1)}s`);
}

try {
  if (cmd === 'list') await list();
  else if (cmd === 'loader') await loader(what);
  else if (cmd === 'play') await play(what);
  else if (cmd === 'export') await exportTo(what, args._[0]);
  else console.log('usage: node motion/cli.mjs list | play <demo|scene.json> | export <demo|scene.json> <out.svg|txt|ans|html> | loader [name] [--run cmd]');
} catch (err) {
  console.error(`error: ${err.message}`);
  process.exit(1);
}
