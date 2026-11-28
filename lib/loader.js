// Terminal loaders: a small scene drawn in place under the cursor while something runs.
//
//   import { createLoader } from './motion/lib/loader.js';
//   const ld = createLoader('pour', { label: 'installing' });
//   ld.progress(0.4);              // optional: with progress the scene is seeked, without it it plays
//   ld.label('linking');
//   ld.done('installed 214 packages');   // or ld.fail('…')
//
// A loader is any scene (a preset name or a spec): its timeline from 0 to iterationDuration is the
// 0..1 progress. Frames are redrawn in place (cursor up, clear line), the cursor is hidden while it
// runs and restored on done / fail / exit / Ctrl-C. When the stream isn't a terminal nothing is
// drawn and only the final line is printed.
import { loadScene } from './scene.js';
import { Surface } from './surface.js';
import { frameOf, toANSI } from './render.js';

const AMBER = '#f2b84b', BLUE = '#5fc4e8', DIM = '#7a8aa0';

/** Preset loader scenes, with the grid each one is drawn at. */
export const LOADERS = {
  dots: { cols: 11, rows: 2, spec: { loop: true, nodes: [
    { id: 'dots', type: 'text', text: 'o o o o o o', x: 0, y: 1, color: AMBER }],
  timeline: [{ target: 'dots.chars', y: [0, -1, 0], duration: 500, delay: { stagger: 70 }, ease: 'inOutSine' }, { wait: 300 }] } },

  bar: { cols: 30, rows: 1, spec: { loop: true, nodes: [
    { id: 'track', type: 'rect', x: 0, y: 0, w: '100%', h: 1, ink: 0.15, color: DIM },
    { id: 'fill', type: 'rect', x: 0, y: 0, w: 0, h: 1, ink: 0.8, color: AMBER }],
  timeline: [{ target: 'fill', w: '100%', duration: 1000, ease: 'linear' }] } },

  comet: { cols: 24, rows: 1, spec: { loop: true, nodes: [
    { id: 'line', type: 'path', path: { type: 'polygon', points: [[0, 0], ['100%', 0]] }, end: 1, pen: '', tail: '', char: '' },
    { id: 'head', type: 'follower', path: 'line', glyph: '@', trail: { length: 0.12, steps: 12 }, color: BLUE }],
  timeline: [{ target: 'head', progress: [0, 1], duration: 1600, ease: 'inOutSine' }] } },

  pour: { cols: 28, rows: 5, spec: { nodes: [
    { id: 'sand', type: 'sand', x: '50%', y: 0, spread: 2, rate: 45, duration: 6000, color: AMBER }],
  timeline: [{ target: 'sand', x: ['10%', '90%', '10%', '90%'], duration: 6000, ease: 'inOutSine' }] } },
};

/** One frame of a loader as terminal lines (pure, for tests): the scene at `time`, with the
 *  label (and percent, when there's progress) after the last line. */
export function loaderFrame(scene, surface, { time, label = '', progress = null, color = 'truecolor' } = {}) {
  scene.timeline.seek(time);
  surface.clear();
  scene.draw(surface);
  const lines = toANSI(frameOf(surface, scene.ramp ?? surface.ramp), { color }).split('\n');
  const pct = progress === null ? '' : `${String(Math.round(progress * 100)).padStart(3)}% `;
  const dim = color ? '\x1b[2m' : '', reset = color ? '\x1b[0m' : '';
  lines[lines.length - 1] += `  ${pct}${dim}${label}${reset}`;
  return lines;
}

/** Start a loader. `what` is a preset name, a scene spec, or { spec, cols, rows }. */
export function createLoader(what = 'dots', {
  stream = process.stdout, label = '', fps = 20, cols, rows, color, includes = {}, signals = true,
} = {}) {
  const preset = typeof what === 'string' ? LOADERS[what] : what.spec ? what : { spec: what };
  if (!preset) throw new Error(`no loader "${what}" (${Object.keys(LOADERS).join(', ')})`);
  const tty = !!stream.isTTY;
  const width = Math.max(10, (stream.columns || 80) - 1);
  const size = { cols: Math.min(width, cols ?? preset.cols ?? 24), rows: rows ?? preset.rows ?? 3, aspect: 2 };
  const scene = loadScene(preset.spec, size, { includes });
  const surface = new Surface(size.cols, size.rows, 2);
  const depth = color ?? (process.env.NO_COLOR ? false : process.env.COLORTERM?.match(/truecolor|24bit/) ? 'truecolor' : '256');
  const span = scene.timeline.iterationDuration || 1;
  const state = { label, progress: null, clock: 0, drawn: 0, finished: false };

  const draw = () => {
    const time = state.progress === null ? state.clock % span : state.progress * span; // no progress: loop it
    const lines = loaderFrame(scene, surface, { time, label: state.label, progress: state.progress, color: depth });
    let out = up(state.drawn);
    out += lines.map((l) => `\x1b[2K${clip(l, width)}`).join('\n');
    stream.write(out);
    state.drawn = lines.length;
  };

  let timer = null, last = performance.now();
  const restore = () => { if (tty) stream.write('\x1b[0m\x1b[?25h'); };
  const onSignal = () => { finish(`${state.label} (interrupted)`, '!'); process.exit(130); };
  const onExit = () => restore();
  if (tty) {
    stream.write('\x1b[?25l');
    draw();
    timer = setInterval(() => {
      const now = performance.now();
      state.clock += now - last;
      last = now;
      draw();
    }, 1000 / fps);
    if (signals) { process.once('SIGINT', onSignal); process.once('exit', onExit); }
  }

  function finish(text, mark) {
    if (state.finished) return;
    state.finished = true;
    clearInterval(timer);
    if (signals) { process.off('SIGINT', onSignal); process.off('exit', onExit); }
    const line = `${mark} ${text ?? state.label}`;
    if (tty) {
      // Clear the loader's lines, put the cursor back where it started and print the result there.
      let out = up(state.drawn);
      out += Array.from({ length: state.drawn }, () => '\x1b[2K').join('\n');
      out += up(state.drawn);
      stream.write(`${out}${line}\n`);
      restore();
    } else stream.write(`${line}\n`);
  }

  return {
    scene,
    progress(p) { state.progress = p === null ? null : Math.min(1, Math.max(0, p)); if (tty && !state.finished) draw(); },
    label(text) { state.label = text; },
    done(text) { finish(text, '+'); },
    fail(text) { finish(text, 'x'); },
  };
}

/** Back to the first of the `n` lines just drawn (`ESC[0A` would move up one, so skip it for one line). */
const up = (n) => (n > 1 ? `\x1b[${n - 1}A\r` : '\r');

/** Cut a line with ANSI escapes to `n` visible characters. */
function clip(line, n) {
  let out = '', seen = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\x1b') {
      const m = /^\x1b\[[0-9;?]*[A-Za-z]/.exec(line.slice(i));
      if (m) { out += m[0]; i += m[0].length - 1; continue; }
    }
    if (seen >= n) continue;
    out += line[i];
    seen++;
  }
  return out;
}
