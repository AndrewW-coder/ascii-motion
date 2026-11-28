// createDrawable + createMotionPath (lib/path.js): a curve drawn on and erased like an SVG stroke
// (two numbers: where the visible part starts and ends along the path), and a comet that rides
// the same path. Stroke characters are picked from the path's direction: - / | \
import { createTimeline, createDrawable, createMotionPath, paths } from '../lib/index.js';

export default {
  id: 'draw-path',
  title: 'Line drawing + motion path',
  blurb: 'Two anime.js SVG helpers in ASCII. createDrawable draws a stroke on and then erases it by animating where the visible part starts and ends along the path. createMotionPath sends a comet along the same path. Each stroke character is picked from the direction of the path at that point, and the comet trails ink that fades behind it.',
  code: `
const curve = paths.lissajous(cx, cy, R, R * .95);
const outer = createDrawable(curve);
const ring = createDrawable(paths.circle(cx, cy, R * .32));
const comet = createMotionPath(curve);

createTimeline({ loop: true })
  .add(ring,  { end: [0, 1], ease: 'inOutQuad', duration: 1200 })
  .add(outer, { end: [0, 1], ease: 'inOutCubic', duration: 2200 }, '<<+=300')
  .add(comet, { progress: [0, 1], ease: 'linear', duration: 3000 }, '-=600')
  .label('erase', '<<+=600')
  .add(outer, { start: [0, 1], ease: 'inOutCubic', duration: 1800 }, 'erase')
  .add(ring,  { start: [0, 1], ease: 'inOutQuad', duration: 1000 }, '<<+=400');`,

  build({ cols, rows, aspect }) {
    const cx = cols / 2, cy = rows / 2;
    const R = Math.min(cols / 2 - 3, ((rows / 2) - 1.5) * aspect); // radius in cell widths
    const curve = paths.lissajous(cx, cy, R, R * 0.95, 3, 2, Math.PI / 4, aspect);
    const outer = createDrawable(curve);
    const inner = createDrawable(paths.circle(cx, cy, R * 0.32, aspect));
    const comet = Object.assign(createMotionPath(curve), { on: 0 });

    const timeline = createTimeline({ loop: true })
      .add(inner, { end: [0, 1], ease: 'inOutQuad', duration: 1200 })
      .add(outer, { end: [0, 1], ease: 'inOutCubic', duration: 2200 }, '<<+=300')
      .add(comet, { progress: [0, 1], on: [{ to: 1, duration: 200 }, { to: 1, duration: 2600 }, { to: 0, duration: 200 }], ease: 'linear', duration: 3000 }, '-=600')
      .label('erase', '<<+=600')
      .add(outer, { start: [0, 1], ease: 'inOutCubic', duration: 1800 }, 'erase')
      .add(inner, { start: [0, 1], ease: 'inOutQuad', duration: 1000 }, '<<+=400')
      .add([], { duration: 400 });

    return {
      timeline,
      ramp: ' .:-=+*#%@',
      draw(s) {
        inner.draw(s);
        outer.draw(s);
        if (comet.on > 0) {
          comet.trail(s, { length: 0.1, steps: 40, ink: comet.on * 0.8 });
          s.put(comet.x, comet.y, '@');
        }
      },
    };
  },
};
