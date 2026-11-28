// A flag in the wind that you can pick up: grab any point of the cloth and drag it around. It runs
// on real time (like the draggable demo); the scene version, scenes/cloth.json, is the scripted one.
import { createTimeline, clothModel, utils } from '../lib/index.js';

const cfg = { wind: 110 }; // kept across rebuilds
const STREAKS = 26;

export default {
  id: 'cloth',
  title: 'Cloth in the wind',
  blurb: 'A Verlet cloth pinned to a pole, blowing in gusty wind. Grab any point and drag it: the point you hold becomes a pin (@) and the rest of the cloth hangs and flaps from it. Let go mid-swing and it keeps the speed your hand gave it. You can pull the pinned edge off the pole too, and it springs back when you let go. Keys: - and = change the wind, c resets the cloth.',
  code: `
const cloth = clothModel({ grid: [16, 8], pin: 'left' });
const state = cloth.init(P);

onPointerDown((x, y) => {
  state.hold = nearestPoint(x, y);     // held like a pin while the button is down
});
onPointerMove((x, y) => { state.hx = x; state.hy = y * aspect; });
onPointerUp(() => state.hold = -1);    // keeps the velocity it was moved with

onTick(() => cloth.step(state, i++, 1000 / 60, P));`,

  build({ cols, rows, aspect }) {
    const pole = { x: Math.round(cols * 0.18), y0: Math.round(rows * 0.1), y1: rows - 3 };
    const frame = { x: pole.x + 1, y: pole.y0 + 1, w: Math.round(cols * 0.55), h: Math.round((rows - 4) * 0.45) };
    const params = { ...frame, gravity: 40, wind: cfg.wind, gust: 60 };
    const P = (k) => params[k];
    const sim = clothModel({ aspect, grid: [16, 8], pin: 'left', seed: 3 });
    let state = sim.init(P);
    let step = 0, acc = 0, clock = 0, hover = false;
    const streaks = Array.from({ length: STREAKS }, (_, i) => ({ x: utils.hash(i, 1, 4) * cols, y: 1 + utils.hash(i, 2, 4) * (rows - 4), len: 2 + Math.floor(utils.hash(i, 3, 4) * 4) }));

    // The cloth point nearest the pointer (aspect-corrected), if it's close enough to grab.
    const nearest = (x, y, reach = 3.5) => {
      let best = -1, bd = reach * reach;
      for (let k = 0; k < state.px.length; k++) {
        const d = (state.px[k] - x) ** 2 + (state.py[k] - y * aspect) ** 2 / (aspect * aspect);
        if (d < bd) { bd = d; best = k; }
      }
      return best;
    };
    const hold = (x, y) => { state.hx = x; state.hy = Math.max(0, Math.min(rows - 1, y)) * aspect; };

    const timeline = createTimeline({ loop: true }).add([], { duration: 1000 });

    return {
      timeline,
      get cursor() { return state.hold >= 0 ? 'grabbing' : hover ? 'grab' : 'default'; },

      tick(dt) {
        clock += dt;
        // Wind swells and drops on its own, around the chosen strength.
        params.wind = cfg.wind * (0.75 + 0.35 * Math.sin(clock / 2300) + 0.15 * Math.sin(clock / 870));
        acc = Math.min(acc + dt, 4 * sim.dt);
        while (acc >= sim.dt) { sim.step(state, step++, sim.dt, P); acc -= sim.dt; }
        for (const s of streaks) { s.x += (params.wind / 6 + 4) * (dt / 1000) * (1 + s.len / 4); if (s.x > cols + 4) s.x = -6; }
      },

      onPointerDown(x, y) {
        const k = nearest(x, y);
        if (k < 0) return false;
        state.hold = k;
        hold(x, y);
        return true;
      },
      onPointerMove(x, y) {
        if (state.hold >= 0) hold(x, y);
        else hover = nearest(x, y) >= 0;
      },
      onPointerUp() { state.hold = -1; },

      onKey(key) {
        if (key === '-' || key === '=' || key === '+') {
          cfg.wind = Math.max(0, Math.min(300, cfg.wind + (key === '-' ? -20 : 20)));
          return true;
        }
        if (key === 'c') { state = sim.init(P); return true; }
        return false;
      },

      draw(s) {
        // Wind streaks behind everything, faint.
        if (cfg.wind > 0) for (const st of streaks) for (let k = 0; k < st.len; k++) s.max(st.x + k, st.y, 0.12 + 0.05 * k);
        for (let y = pole.y0; y <= pole.y1; y++) s.put(pole.x, y, '|', '#7a8aa0');
        s.put(pole.x, pole.y0 - 1, 'o', '#7a8aa0');
        for (let x = pole.x - 3; x <= pole.x + 3; x++) s.put(x, pole.y1 + 1, '=', '#7a8aa0');
        const before = s.glyph.slice();
        sim.draw(state, s);
        // Tint the cells the cloth drew (its glyphs), and the held point brighter.
        for (let j = 0; j < s.glyph.length; j++) if (s.glyph[j] !== before[j]) s.setColor(j, s.glyph[j] === '@' ? '#f2b84b' : '#e86f5f');
        s.text(1, rows - 1, `wind ${String(Math.round(params.wind)).padStart(3)} (${cfg.wind})  ${state.hold >= 0 ? 'holding' : 'drag the cloth'}  ·  [-/=] wind  ·  c reset`);
      },
    };
  },
};
