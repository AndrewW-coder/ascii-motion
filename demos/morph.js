// morphTo via createShape (lib/shapes.js): one shape becoming another. Each shape is a signed
// distance field (negative inside), and morphing blends the two fields, so the outline flows
// smoothly between any pair of shapes. Inside, ink deepens toward the middle, so the shape reads
// as a filled, shaded blob.
import { createTimeline, spring, createShape } from '../lib/index.js';
export default {
  id: 'morph',
  title: 'Shape morph',
  blurb: "morphTo in ASCII. Each shape is a distance field that is negative inside and positive outside. Blending two fields makes the outline flow between any two shapes. One property, morph, drives the whole sequence: circle, square, star, heart, then back to circle. Each step uses a different spring() or ease, so you can compare how they settle.",
  code: `
const shape = createShape({
  shapes: ['circle', 'square', 'star', 'heart'], x, y, size,
});

createTimeline({ loop: true })
  .add(shape, { morph: 1, rotate: 45, ease: spring({ bounce: .5 }) })
  .add(shape, { morph: 2, rotate: 0,  ease: 'outElastic(1, .5)', duration: 1400 }, '+=500')
  .add(shape, { morph: 3, scale: [1, 1.12, 1], ease: 'inOutBack', duration: 1000 }, '+=500')
  .add(shape, { morph: 4, ease: spring({ bounce: .3, duration: 800 }) }, '+=700')
  .add({ duration: 500 });

// draw: d = lerp(sdf[floor(morph)], sdf[floor(morph) + 1], fract(morph))`,

  build({ cols, rows, aspect }) {
    const shape = createShape({
      shapes: ['circle', 'square', 'star', 'heart'],
      x: cols / 2, y: rows / 2 - 1,
      size: Math.min(cols * 0.28, (rows * aspect) * 0.36),
    });

    const timeline = createTimeline({ loop: true })
      .label('square')
      .add(shape, { morph: 1, rotate: 45, ease: spring({ bounce: 0.5 }) })
      .label('star', '+=500')
      .add(shape, { morph: 2, rotate: 0, ease: 'outElastic(1, .5)', duration: 1400 }, 'star')
      .label('heart', '+=500')
      .add(shape, { morph: 3, scale: [{ to: 1.12, duration: 500 }, { to: 1, duration: 500 }], ease: 'inOutBack', duration: 1000 }, 'heart')
      .label('circle', '+=700')
      .add(shape, { morph: 4, ease: spring({ bounce: 0.3, duration: 800 }) }, 'circle')
      .add([], { duration: 500 });

    return {
      timeline,
      ramp: ' .:-=+*#%@',
      draw(s) {
        shape.draw(s);
        s.text(Math.round(cols / 2), rows - 1, `morph = ${shape.morph.toFixed(2)}  ${shape.name}`, 'center');
      },
    };
  },
};