// A lit 3D solid you spin by hand: drag to turn it, let go mid-drag to fling it, scroll to zoom,
// pick a shape to morph into, and drag the light (*) around to move the shading.
import { createTimeline, parseEase } from '../lib/index.js';
import { sampleShapes, blendShapes, renderPoints, createOrbit, rotX, rotY, mul, SHAPE_NAMES } from '../lib/3d.js';

const MORPH_MS = 900;
const inOut = parseEase('inOutCubic');
const startPose = () => mul(rotX(-1.05), rotY(0.35));
// Lighting to colour: shadow, mid, lit, highlight.
const TINTS = [[0.3, '#56657a'], [0.55, '#8c9bb0'], [0.82, '#e0b664'], [2, '#fff0cc']];

let shapes = null; // sampled once, shared by every build
// Kept across rebuilds (a resize rebuilds the demo), so the view doesn't jump.
const view = { rot: startPose(), zoom: 1, shape: 0, sun: null };

export default {
  id: 'solid',
  title: '3D solid',
  blurb: 'A lit 3D shape made of points: each frame they are rotated, projected with perspective and the nearest one per cell is kept (a z-buffer); its lighting picks the character. Drag to spin it and let go mid-drag to fling it; it slows back to an idle spin. Scroll (or + and -) to zoom. Pick a shape below (or keys 1 to 4) and it morphs there: every shape is sampled on the same grid, so point k of the torus becomes point k of the cube. Drag the * to move the light. c resets the view.',
  code: `
import { sampleShapes, blendShapes, renderPoints, createOrbit } from './lib/3d.js';

const shapes = sampleShapes(['torus', 'sphere', 'cube', 'knot']);
const orbit = createOrbit({ aspect });        // grab, drag, fling

onPointerDown((x, y, t) => orbit.grab(x, y, t));
onPointerMove((x, y, t) => orbit.move(x, y, t));
onPointerUp(() => orbit.release());

onTick((dt) => {
  orbit.tick(dt);                              // inertia, easing back to an idle spin
  weights = mix(from, to, inOutCubic(t += dt / 900));
});
draw((surface) => renderPoints(surface, blendShapes(shapes, weights),
  { rot: orbit.rot, scale: 14 * zoom, light }));`,

  build({ cols, rows, aspect }) {
    shapes ??= sampleShapes(SHAPE_NAMES);
    const H = rows - 2; // the stage; the last two rows are the controls
    const cx = cols / 2, cy = (H - 1) / 2;
    const fit = Math.min(cols, H * aspect) * 0.34;
    const orbit = createOrbit({ aspect, rot: view.rot });
    let zoom = view.zoom, grabbed = null, hover = null;

    // The light: a * on screen. Its offset from the centre (and a bit towards the viewer) is the
    // direction light comes from.
    view.sun ??= { fx: 0.22, fy: 0.18 };
    const sun = () => ({ x: Math.round(view.sun.fx * (cols - 1)), y: Math.round(view.sun.fy * (H - 1)) });
    const lightDir = () => { const s = sun(); return [(s.x - cx) / fit, (-(s.y - cy) * aspect) / fit, -1]; };

    // Morph state: weights over the shapes, eased from `from` to the chosen shape.
    let weights = SHAPE_NAMES.map((_, i) => +(i === view.shape)), from = weights, t = 1, dirty = true;
    let cloud = null;
    const morphTo = (i) => {
      if (i === view.shape && t >= 1) return;
      from = weights.slice(); view.shape = i; t = 0;
    };

    // Shape buttons on the last row.
    const buttons = []; let bx = 2;
    SHAPE_NAMES.forEach((name, i) => { const label = `${i + 1} ${name}`; buttons.push({ x: bx, w: label.length + 2, label }); bx += label.length + 5; });
    const buttonAt = (x, y) => (Math.round(y) === rows - 1 ? buttons.findIndex((b) => x >= b.x - 1.5 && x < b.x + b.w - 0.5) : -1);
    const onSun = (x, y) => { const s = sun(); return Math.abs(x - s.x) <= 1.5 && Math.abs(y - s.y) <= 1; };

    const buffers = { depth: new Float32Array(cols * rows), lum: new Float32Array(cols * rows) };
    const timeline = createTimeline({ loop: true }).add([], { duration: 1000 });

    return {
      timeline,
      ramp: ' .:-=+*#%@',
      get cursor() {
        if (grabbed) return 'grabbing';
        return hover === 'button' ? 'pointer' : 'grab';
      },

      tick(dt) {
        view.rot = orbit.tick(dt);
        zoom += (view.zoom - zoom) * (1 - Math.exp(-dt / 90));
        if (t < 1) {
          t = Math.min(1, t + dt / MORPH_MS);
          const e = inOut(t);
          weights = from.map((w, i) => w + ((i === view.shape ? 1 : 0) - w) * e);
          dirty = true;
        }
      },

      onPointerDown(x, y, now) {
        const b = buttonAt(x, y);
        if (b >= 0) { morphTo(b); return false; }
        if (onSun(x, y)) { grabbed = 'sun'; return true; }
        grabbed = 'orbit';
        orbit.grab(x, y, now);
        return true;
      },
      onPointerMove(x, y, now) {
        if (grabbed === 'sun') {
          view.sun = { fx: Math.max(0, Math.min(1, x / (cols - 1))), fy: Math.max(0, Math.min(1, y / (H - 1))) };
        } else if (grabbed === 'orbit') orbit.move(x, y, now);
        else hover = buttonAt(x, y) >= 0 ? 'button' : onSun(x, y) ? 'sun' : null;
      },
      onPointerUp() { if (grabbed === 'orbit') orbit.release(); grabbed = null; },
      onWheel(dy) { view.zoom = Math.max(0.45, Math.min(2.2, view.zoom * Math.exp(-dy * 0.0012))); return true; },

      onKey(key) {
        const n = +key;
        if (n >= 1 && n <= SHAPE_NAMES.length) { morphTo(n - 1); return true; }
        if (key === '+' || key === '=') { this.onWheel(-180); return true; }
        if (key === '-' || key === '_') { this.onWheel(180); return true; }
        if (key === 'c') {
          orbit.rot = startPose(); orbit.vx = orbit.idle; orbit.vy = 0;
          view.zoom = 1; view.sun = { fx: 0.22, fy: 0.18 };
          return true;
        }
        return false;
      },

      draw(s) {
        if (dirty || !cloud) { cloud = blendShapes(shapes, weights, cloud); dirty = false; }
        const { lum } = renderPoints(s, cloud, { rot: orbit.rot, cx, cy, scale: fit * zoom, light: lightDir(), buffers, rows: H });
        for (let i = 0; i < cols * H; i++) {
          if (lum[i] < 0) continue;
          for (const [top, c] of TINTS) if (lum[i] < top) { s.setColor(i, c); break; }
        }
        // The light.
        const sp = sun();
        s.put(sp.x, sp.y, '*', '#ffd27a');
        if (grabbed === 'sun' || hover === 'sun') { s.put(sp.x - 1, sp.y, '(', '#ffd27a'); s.put(sp.x + 1, sp.y, ')', '#ffd27a'); }
        // Controls.
        s.text(1, rows - 2, 'drag to spin, let go to fling  ·  scroll or +/- zoom  ·  drag * to move the light  ·  c reset');
        buttons.forEach((b, i) => {
          const on = i === view.shape;
          s.text(b.x, rows - 1, b.label);
          for (let k = 0; k < b.label.length; k++) s.setColor((rows - 1) * cols + b.x + k, on ? '#f2b84b' : '#7a8aa0');
          if (on) { s.put(b.x - 1, rows - 1, '[', '#f2b84b'); s.put(b.x + b.label.length, rows - 1, ']', '#f2b84b'); }
        });
      },
    };
  },
};
