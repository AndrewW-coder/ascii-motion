// anime.js's signature effect: a grid of elements animated with stagger({ grid, from }),
// so a wave spreads out from one point. Here every element is a single character, and its
// "scale" becomes ink density: '.' at rest, '@' at the crest.
// The grid rests until clicked. Each click launches its own one-shot timeline on its own copy of
// the grid's properties, and the ripples are summed when drawing, so they overlap and interfere.
import { createTimeline, stagger } from '../lib/index.js';

const MAX_RIPPLES = 12;

// The wave every click ripple plays, as keyframes.
const wave = (gc, gr, from) => ({
  scale: [{ to: 1, ease: 'outSine', duration: 260 }, { to: 0, ease: 'inOutQuad', duration: 1100 }],
  y: [{ to: -1, ease: 'outQuad', duration: 260 }, { to: 0, ease: 'outElastic(1, .4)', duration: 1100 }],
  delay: stagger(55, { grid: [gc, gr], from }),
});

// One dot's keyframes, sampled every millisecond. Shared by all ripples (and all builds).
let table;
function waveTable() {
  if (table) return table;
  const probe = { scale: 0, y: 0 };
  const { scale, y } = wave(1, 1, 0);
  const tl = createTimeline({ autoplay: false }).add(probe, { scale, y });
  const len = Math.ceil(tl.duration) + 1;
  const S = new Float32Array(len), Y = new Float32Array(len);
  for (let k = 0; k < len; k++) { S[k] = tl.sample(probe, 'scale', k); Y[k] = tl.sample(probe, 'y', k); }
  return (table = { scale: S, y: Y, len });
}

export default {
  id: 'grid-stagger',
  title: 'Grid stagger',
  blurb: 'Click anywhere on the grid. Each click sends a wave of scale and lift out from that point, using stagger() with grid and from. Each dot is one character. Its scale is shown as ink density, and its lift moves between rows with sub-cell blending. Click as often as you like: every click is its own one-shot timeline, and overlapping waves add up.',
  code: `
const wave = {
  scale: [
    { to: 1, ease: 'outSine', duration: 260 },
    { to: 0, ease: 'inOutQuad', duration: 1100 },
  ],
  y: [
    { to: -1, ease: 'outQuad', duration: 260 },
    { to: 0, ease: 'outElastic(1, .4)', duration: 1100 },
  ],
};

// every click: a one-shot timeline of its own, from the clicked dot
grid.onclick = (i) => {
  const ripple = dots.map(() => ({ scale: 0, y: 0 }));
  ripples.push(ripple);
  createTimeline().add(ripple, {
    ...wave,
    delay: stagger(55, { grid: [cols, rows], from: i }),
  });
};

// draw: each dot = the sum of every ripple's values`,

  build({ cols, rows }) {
    const gx = 2, gy = 1; // two columns per dot ~ square spacing, since cells are ~2:1
    const gc = Math.floor((cols - 2) / gx), gr = rows - 2;
    const ox = Math.round((cols - (gc - 1) * gx) / 2), oy = 1;
    const dots = [];
    for (let j = 0; j < gr; j++) for (let i = 0; i < gc; i++) dots.push({ x: ox + i * gx, y0: oy + j * gy, scale: 0, y: 0 });

    // No base animation: the stage just needs a clock (its pause also freezes the ripples).
    const timeline = createTimeline({ loop: true }).add([], { duration: 1000 });

    // Every dot plays the same keyframes, only shifted by its stagger delay. So the keyframes are
    // sampled once, from a one-dot timeline, into a 1 ms lookup table; a ripple is then just its
    // start time plus a delay per dot. (A full timeline per click cost ~20-80 ms to build and
    // several ms per frame to tick, which is what made clicks lag.)
    const { scale: S, y: Y, len: LEN } = waveTable();
    const ripples = []; // { t: ms since click, delay: Float32Array, end }

    return {
      timeline,
      ramp: ' .:-=+*#%@',
      tick(dt) {
        for (const r of ripples) r.t += dt;
        for (let k = ripples.length - 1; k >= 0; k--) if (ripples[k].t > ripples[k].end) ripples.splice(k, 1);
      },
      draw(s) {
        for (let i = 0; i < dots.length; i++) {
          let scale = 0, y = 0;
          for (const r of ripples) {
            const k = Math.round(r.t - r.delay[i]);
            if (k <= 0 || k >= LEN) continue;
            scale += S[k]; y += Y[k];
          }
          const d = dots[i];
          s.splat(d.x, d.y0 + Math.max(-2, y), 0.12 + 0.88 * Math.min(1.2, scale));
        }
        s.text(cols - 1, rows - 1, ripples.length ? `${ripples.length} ripple${ripples.length > 1 ? 's' : ''}` : 'click anywhere', 'right');
      },
      onClick(cx, cy) {
        const i = Math.round((cx - ox) / gx), j = Math.round((cy - oy) / gy);
        if (i < 0 || j < 0 || i >= gc || j >= gr) return false;
        const delayOf = wave(gc, gr, j * gc + i).delay, n = dots.length;
        const delay = new Float32Array(n);
        let max = 0;
        for (let k = 0; k < n; k++) { delay[k] = delayOf(dots[k], k, n); if (delay[k] > max) max = delay[k]; }
        ripples.push({ t: 0, delay, end: max + LEN });
        if (ripples.length > MAX_RIPPLES) ripples.shift();
        return false; // nothing to rebuild: the ripple just joins in
      },
    };
  },
};
