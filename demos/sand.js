// Falling sand you pour yourself: click and hold to pour, pick a colour from the swatches.
// Unlike the scene version (scenes/sand.json) this runs on real time, like the draggable demo,
// since a hand pouring isn't a function of the timeline.
import { createTimeline, sandModel } from '../lib/index.js';
import { loadScene } from '../lib/scene.js';

const PALETTE = ['#f2b84b', '#e86f5f', '#5fc4e8', '#8fd18a', '#b68cf0', '#e8e4d8'];
const NAMES = ['amber', 'coral', 'sky', 'moss', 'violet', 'chalk'];
const RATE = 420; // grains per second while the button is down

// Kept across rebuilds, so the chosen colour survives a resize.
const ui = { colour: 0 };

export default {
  id: 'sand',
  title: 'Falling sand',
  blurb: 'Click and hold to pour sand; drag to move the stream. Pick a colour from the swatches along the bottom (or keys 1 to 6). Each grain keeps its colour as it falls and slides, so layers stay striped. The big letters are solid: they are a scene node drawn once and read back as a mask. Keys: c clears, d opens the floor to drain it.',
  code: `
// four grains per character cell; each grain stores a colour index
const sim = sandModel({ cols, rows, solid: lettersMask, palette });
const state = sim.init();

onPointerDown(() => pouring = true);
onTick(() => {
  state.paint = colour + 1;                 // grains poured now get this colour
  sim.step(state, i++, 1000 / 60, (k) => ({ x, y, rate: pouring ? 420 : 0,
                                             spread: 3, drain })[k]);
});
draw(() => sim.draw(state, surface));        // each cell takes its grains' main colour`,

  build({ cols, rows, aspect }) {
    // The letters, drawn once into a scratch surface and turned into solid cells.
    const word = loadScene({ nodes: [{ id: 'word', type: 'bigtext', text: 'SAND', x: '50%', y: '64%', rows: '30%', ink: 0.55, color: '#7a8aa0' }], timeline: [] },
      { cols, rows: rows - 2, aspect });
    const solid = new Uint8Array(cols * (rows - 2));
    let sim = null, state = null;
    const params = { x: cols / 2, y: 1, rate: 0, spread: 3, drain: 0 };
    const P = (k) => params[k];
    let step = 0, acc = 0, pouring = false, hover = -1;

    // Swatches on the last row: "1 ### 2 ### ..."; remember where each one is to click it.
    const swatches = PALETTE.map((_, i) => ({ x: 2 + i * 8, w: 6 }));
    const swatchAt = (x, y) => (Math.round(y) >= rows - 1 ? swatches.findIndex((s) => x >= s.x - 0.5 && x < s.x + s.w - 0.5) : -1);

    function ensure(surface) {
      if (sim) return;
      // First frame: draw the letters into the surface to read them back as the mask.
      word.draw(surface);
      for (let j = 0; j < solid.length; j++) solid[j] = surface.ink[j] >= 0.5 ? 1 : 0;
      sim = sandModel({ cols, rows: rows - 2, palette: PALETTE, solid });
      state = sim.init();
      surface.clear();
    }

    const timeline = createTimeline({ loop: true }).add([], { duration: 1000 });

    return {
      timeline,
      ramp: ' .:-=+*#%@',
      get cursor() { return hover >= 0 ? 'pointer' : 'crosshair'; },

      tick(dt) {
        if (!sim) return;
        acc = Math.min(acc + dt, 4 * sim.dt);
        params.rate = pouring ? RATE : 0;
        state.paint = ui.colour + 1;
        while (acc >= sim.dt) { sim.step(state, step++, sim.dt, P); acc -= sim.dt; }
      },

      onPointerDown(x, y) {
        const i = swatchAt(x, y);
        if (i >= 0) { ui.colour = i; return false; }
        pouring = true;
        params.x = x; params.y = Math.max(0, Math.min(rows - 3, y));
        return true;
      },
      onPointerMove(x, y) {
        hover = swatchAt(x, y);
        if (pouring) { params.x = x; params.y = Math.max(0, Math.min(rows - 3, y)); }
      },
      onPointerUp() { pouring = false; },

      onKey(key) {
        if (key >= '1' && key <= String(PALETTE.length)) { ui.colour = +key - 1; return true; }
        if (key === 'c') { if (sim) state = sim.init(); return true; }
        if (key === 'd') { params.drain = params.drain ? 0 : 1; return true; }
        return false;
      },

      draw(s) {
        ensure(s);
        word.draw(s);
        sim.draw(state, s);
        // Swatch row and status.
        swatches.forEach((sw, i) => {
          const on = i === ui.colour;
          s.put(sw.x - 1, rows - 1, on ? '[' : ' ');
          s.put(sw.x + sw.w - 2, rows - 1, on ? ']' : ' ');
          s.text(sw.x, rows - 1, String(i + 1));
          for (let k = 1; k < sw.w - 2; k++) s.put(sw.x + k, rows - 1, on ? '#' : '=', PALETTE[i]);
        });
        const grains = state ? state.g.reduce((n, v) => n + (v > 0), 0) : 0;
        s.text(swatches.at(-1).x + 8, rows - 1, `${NAMES[ui.colour].padEnd(6)}  ${String(grains).padStart(5)} grains  ${params.drain ? 'floor open' : ''}`);
        s.text(1, rows - 2, 'click and hold to pour  ·  1-6 colour  ·  c clear  ·  d drain');
      },
    };
  },
};
