// scrambleText (lib/text.js): characters churn through a random set, then settle on the real
// text in order. The churn is chosen by hash(character, time bucket) rather than Math.random,
// so scrubbing back and forth reproduces the same noise.
import { createTimeline, stagger, scrambleText } from '../lib/index.js';

const LINES = [
  { text: 'ASCII MOTION', chars: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', from: 'first' },
  { text: 'a tween engine in plain text', chars: 'abcdefghijklmnopqrstuvwxyz', from: 'first' },
  { text: "scrambleText({ chars: '01' })", chars: '01', from: 'center' },
  { text: 'every frame is a function of time', chars: '!<>-_\\/[]{}=+*^?#', from: 'random' },
  { text: 'reveal from the last character', chars: '.:-=+*#%@', from: 'last' },
];

export default {
  id: 'scramble',
  title: 'Scramble text',
  blurb: "A recreation of anime.js's scrambleText. Each line reveals in an order set by stagger(): from the first character, the centre, the last, or a seeded random order. Characters churn through their own character set and then settle. The churn comes from a hash of the time, so scrubbing backwards plays it in reverse exactly.",
  code: `
createTimeline({ loop: true })
  .add(lines, {
    text: scrambleText({ chars, from }),
    duration: 1400, ease: 'inOutQuad',
    delay: stagger(350),
  })
  .add(lines, {
    // scramble back out, all at once
    reveal: 0, duration: 700, ease: 'inQuad',
  }, '+=1600');`,

  build({ cols, rows }) {
    const gap = 2;
    const top = Math.round((rows - (LINES.length - 1) * gap) / 2);
    const lines = LINES.map((l, k) => Object.assign(scrambleText(l.text, { chars: l.chars, from: l.from, seed: 3 + k }),
      { from: l.from, x: Math.round((cols - l.text.length) / 2), y: top + k * gap }));

    const timeline = createTimeline({ loop: true })
      .add(lines, { reveal: [0, 1], duration: 1400, ease: 'inOutQuad', delay: stagger(350) })
      .add(lines, { reveal: 0, duration: 700, ease: 'inQuad' }, '+=1600')
      .add([], { duration: 300 });

    return {
      timeline,
      draw(s, tl) {
        for (const l of lines) {
          l.draw(s, l.x, l.y, tl.currentTime);
          s.text(2, l.y, `from: '${l.from}'`);
        }
      },
    };
  },
};
