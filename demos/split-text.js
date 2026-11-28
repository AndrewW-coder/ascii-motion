// splitText (lib/text.js) at normal text size: every character is its own animatable object,
// grouped into words and lines, so stagger() can run by character, by word or by line.
import { createTimeline, stagger, splitText } from '../lib/index.js';
import { hash } from '../lib/util.js';

const TEXT = `every character is a target
words and lines are groups
stagger them any way you like`;

export default {
  id: 'split-text',
  title: 'Split text',
  blurb: 'splitText gives you one object per character, with words and lines as groups. Each one has a home position plus x, y and opacity to animate. Here the characters drop in one by one, the words hop in turn, each line slides in from the side, and then everything scatters by a seeded random stagger and comes back together.',
  code: `
const { chars, words, lines } = splitText(TEXT, { x: cols / 2, y, align: 'center', lineHeight: 2 });

createTimeline({ loop: true })
  .label('chars')
  .add(chars, { y: [-4, 0], opacity: [0, 1], ease: 'outBounce',
                duration: 600, delay: stagger(18) })
  .label('words', '+=300')
  .add(words, { y: [{ to: -2, ease: 'outQuad' }, { to: 0, ease: 'outBounce' }],
                duration: 700, delay: stagger(120) }, 'words')
  .label('lines', '+=200')
  .add(lines, { x: [{ to: 6 }, { to: 0, ease: 'outElastic(1, .5)' }],
                duration: 900, delay: stagger(150) }, 'lines')
  .label('scatter', '+=200')
  .add(chars, { x: () => rand(-20, 20), y: () => rand(-6, 6),
                ease: 'inOutExpo', duration: 900,
                delay: stagger(6, { from: 'random' }) }, 'scatter')
  .add(chars, { x: 0, y: 0, ease: 'outExpo', duration: 1100,
                delay: stagger(6, { from: 'center' }) }, '+=400');`,

  build({ cols, rows }) {
    const lineCount = TEXT.split('\n').length, gap = 2;
    const top = Math.round(rows / 2 - ((lineCount - 1) * gap) / 2);
    const { chars, words, lines } = splitText(TEXT, { x: Math.round(cols / 2), y: top, align: 'center', lineHeight: gap });
    // Words and lines are groups: tweening the group's offset moves every character in it.
    const wordOffsets = words.map(() => ({ y: 0 }));
    const lineOffsets = lines.map(() => ({ x: 0 }));

    const timeline = createTimeline({ loop: true })
      .label('chars')
      .add(chars, { y: [-4, 0], opacity: [0, 1], ease: 'outBounce', duration: 600, delay: stagger(18) })
      .label('words', '+=300')
      .add(wordOffsets, { y: [{ to: -2, ease: 'outQuad', duration: 250 }, { to: 0, ease: 'outBounce', duration: 450 }], delay: stagger(120) }, 'words')
      .label('lines', '+=200')
      .add(lineOffsets, { x: [{ to: 6, ease: 'outQuad', duration: 300 }, { to: 0, ease: 'outElastic(1, .5)', duration: 600 }], delay: stagger(150) }, 'lines')
      .label('scatter', '+=200')
      .add(chars, {
        x: (_, i) => Math.round((hash(i, 1) - 0.5) * 40), y: (_, i) => Math.round((hash(i, 2) - 0.5) * 12),
        ease: 'inOutExpo', duration: 900, delay: stagger(6, { from: 'random' }),
      }, 'scatter')
      .add(chars, { x: 0, y: 0, ease: 'outExpo', duration: 1100, delay: stagger(6, { from: 'center' }) }, '+=400')
      .add(chars, { opacity: 0, duration: 300, delay: stagger(8, { from: 'last' }) }, '+=900')
      .add([], { duration: 300 });

    return {
      timeline,
      draw(s) {
        for (const c of chars) {
          if (c.opacity < 0.5) continue;
          s.put(c.x0 + c.x + lineOffsets[c.line].x, c.y0 + c.y + wordOffsets[c.word].y, c.char);
        }
      },
    };
  },
};
