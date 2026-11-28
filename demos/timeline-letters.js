// splitText + createTimeline: big letters made of characters, choreographed with labels and
// relative positions. Letter shapes come from rasterizing a font into per-cell coverage, so the
// antialiased edges become lighter characters of the ramp.
import { createTimeline, stagger } from '../lib/index.js';
import { rasterWord, drawLetter } from '../lib/raster.js';
import { hash } from '../lib/util.js';

const WORD = 'MOTION';

export default {
  id: 'timeline-letters',
  title: 'Timeline + split text',
  blurb: 'A word split into letters and choreographed on one timeline. The letters drop in with a bounce, a wave runs through them, a glint sweeps across, and then they burst into particles and re-form. Labels mark each stage on the scrubber. Drag the scrubber to see that every frame is a pure function of time.',
  code: `
const { chars } = splitText('h1', { chars: true });

createTimeline({ loop: true })
  .label('drop')
  .add(chars, {
    y: [-rows, 0], opacity: [0, 1],
    ease: 'outBounce', duration: 900,
    delay: stagger(90),
  })
  .label('wave', '+=150')
  .add(chars, {
    y: [{ to: -3, ease: 'outQuad' }, { to: 0, ease: 'inQuad' }],
    duration: 500, delay: stagger(70),
  }, 'wave')
  .label('glint', '<-=200')
  .add(glint, { x: [-10, cols + 10], ease: 'inOutSine', duration: 900 }, 'glint')
  .label('burst', '+=300')
  .add(chars, { burst: [0, 1], ease: 'inExpo', duration: 600,
                delay: stagger(60, { from: 'center' }) }, 'burst')
  .add(chars, { burst: 0, ease: 'outExpo', duration: 900,
                delay: stagger(60, { from: 'center' }) }, '+=250')
  .add({ duration: 500 });`,

  build({ cols, rows, aspect }) {
    // splitText for big letters: start tall, shrink until the word fits 90% of the width.
    const { letters } = rasterWord(WORD, {
      rows: Math.max(5, Math.floor(rows * 0.42)), maxWidth: cols * 0.9, aspect, center: [cols / 2, rows / 2],
    });
    for (const l of letters) Object.assign(l, { opacity: 0, burst: 0 });
    const baseY = letters[0].y0;
    const glint = { x: -999 };

    const timeline = createTimeline({ loop: true })
      .label('drop')
      .add(letters, { y: [-rows, 0], opacity: [0, 1], ease: 'outBounce', duration: 900, delay: stagger(90) })
      .label('wave', '+=150')
      .add(letters, { y: [{ to: -3, ease: 'outQuad' }, { to: 0, ease: 'inQuad' }], duration: 500, delay: stagger(70) }, 'wave')
      .label('glint', '<-=200')
      .add(glint, { x: [-10, cols + 10], ease: 'inOutSine', duration: 900 }, 'glint')
      .label('burst', '+=300')
      .add(letters, { burst: [0, 1], ease: 'inExpo', duration: 600, delay: stagger(60, { from: 'center' }) }, 'burst')
      .add(letters, { burst: 0, ease: 'outExpo', duration: 900, delay: stagger(60, { from: 'center' }) }, '+=250')
      .add([], { duration: 500 });

    return {
      timeline,
      ramp: ' .:-=+*#%@',
      draw(s) {
        s.text(2, rows - 1, `t = ${Math.round(timeline.currentTime % timeline.cycle)} ms`);
        for (const l of letters) {
          if (l.opacity <= 0.01) continue;
          drawLetter(s, l, {
            at(px, py, mx, my, ink) {
              if (l.burst > 0) {
                // Every cell flies off in its own direction, picked by a hash so scrubbing is exact.
                const a = hash(l.index, mx, my) * Math.PI * 2, r = 4 + hash(my, l.index, mx) * 26;
                px += Math.cos(a) * r * l.burst;
                py += (Math.sin(a) * r * l.burst) / aspect;
                ink *= 1 - 0.6 * l.burst;
              }
              const g = Math.abs(px - glint.x + (py - baseY) * 0.6);
              if (g < 3) ink += 0.9 * (1 - g / 3);
              return [px, py, ink];
            },
          });
        }
      },
    };
  },
};
