// The easing gallery: one row per ease, a character racing along its track.
// The trail behind each runner is sampled from the timeline a few ms in the past (tl.sample),
// so it's long where the ease is fast and vanishes where it's slow, and still scrubs exactly.
import { createTimeline, spring } from '../lib/index.js';

const EASES = [
  ['linear'], ['inOut'], ['outQuad'], ['inOutCubic'], ['outExpo'], ['inOutCirc'],
  ['outBack'], ['inOutBack'], ['outBounce'], ['outElastic(1, .3)'], ['inOutElastic'],
  ['steps(8)'], ['spring({ bounce: .5 })', spring({ bounce: 0.5, duration: 700 })],
];

export default {
  id: 'easings',
  title: 'Easings',
  blurb: 'One row per built-in ease, running there and back with alternate. Each trail is the same property sampled a few milliseconds earlier. A long trail means fast movement and no trail means the runner is easing in or out. Positions between cells are blended across two characters, so slow ease tails glide instead of jumping a cell at a time.',
  code: `
const tl = createTimeline({ loop: true, alternate: true });
eases.forEach((ease, i) => {
  tl.add(runners[i], { x: track, ease, duration: 1600 }, 0);
});
tl.add({ duration: 500 });

// trail: where the runner was 16..96 ms ago
for (let k = 1; k <= 6; k++)
  tl.sample(runner, 'x', tl.currentTime - k * 16);`,

  build({ cols, rows }) {
    const gutter = 26;
    const x0 = gutter + 2, x1 = cols - 4;
    // Runners travel the middle of the track, leaving room on both sides to show overshoot.
    const m = Math.round((x1 - x0) * 0.12), a = x0 + m, b = x1 - m;
    const pos = (v) => Math.max(x0, Math.min(x1, a + v * (b - a)));
    const n = EASES.length;
    const gap = Math.max(1, Math.min(3, Math.floor((rows - 2) / n)));
    const top = Math.max(1, Math.floor((rows - (n - 1) * gap) / 2));
    const runners = EASES.map(([name, fn], i) => ({ name, x: 0, row: top + i * gap, fn: fn ?? name }));

    const timeline = createTimeline({ loop: true, alternate: true });
    for (const r of runners) timeline.add(r, { x: [0, 1], ease: r.fn, duration: 1600 }, 0);
    timeline.add([], { duration: 500 });

    return {
      timeline,
      ramp: ' .:-=+*#%@',
      draw(s, tl) {
        for (const r of runners) {
          s.text(gutter - 1, r.row, r.name, 'right');
          for (let x = x0; x <= x1; x++) s.max(x, r.row, 0.12);
          s.put(x0 - 1, r.row, '|');
          s.put(x1 + 1, r.row, '|');
          for (let k = 6; k >= 1; k--) {
            const px = tl.sample(r, 'x', tl.currentTime - k * 16);
            s.splat(pos(px), r.row, 0.55 * Math.pow(0.72, k));
          }
          s.splat(pos(r.x), r.row, 1.1);
        }
      },
    };
  },
};
