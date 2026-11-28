// Text tools, after anime.js's splitText and scrambleText. Everything is plain objects with
// numeric properties, so the results can be handed straight to animate() / timeline.add().
import { stagger } from './stagger.js';
import { hash } from './util.js';

/**
 * splitText: one animatable object per character (and per word).
 * Each char has a home position (x0, y0) and offsets you animate: x, y (added to home),
 * opacity (drawn when >= .5, since a glyph can't be half visible) and char (override).
 * Words and lines are listed as groups (arrays of chars) for staggering a whole group at once.
 * @returns {{ chars: object[], words: object[][], lines: object[][], width: number, draw(surface) }}
 */
export function splitText(str, { x = 0, y = 0, align = 'left', lineHeight = 1 } = {}) {
  const text = String(str).split('\n');
  const chars = [], words = [], lines = text.map(() => []);
  let src = 0; // index into the original string, newlines included
  text.forEach((line, row) => {
    const base = src; src += line.length + 1;
    const ox = align === 'center' ? x - Math.floor(line.length / 2) : align === 'right' ? x - line.length : x;
    let word = null;
    [...line].forEach((ch, col) => {
      if (ch === ' ') { word = null; return; }
      const c = { char: ch, index: chars.length, src: base + col, line: row, x0: ox + col, y0: y + row * lineHeight, x: 0, y: 0, opacity: 1 };
      chars.push(c);
      lines[row].push(c);
      if (!word) words.push((word = []));
      word.push(c);
      c.word = words.length - 1;
    });
  });
  return {
    chars, words, lines,
    width: Math.max(...text.map((l) => l.length)),
    draw(s) { for (const c of chars) if (c.opacity >= 0.5) s.put(c.x0 + c.x, c.y0 + c.y, c.char); },
  };
}

/**
 * scrambleText: text that churns through a character set and settles, character by character.
 * Animate `reveal` from 0 to 1 (or back). The order comes from stagger({ from }) so it can start
 * at the first, last or centre character or a seeded random one. The churn is picked by
 * hash(character, time bucket), so the same time always shows the same noise: scrubbing works.
 *
 * @param {string} text
 * @param {object} o  chars (the noise set), from, settle (how many characters behind the reveal
 *                    front still churn), rate (ms per change of noise), seed, cursor ('' to hide)
 */
export function scrambleText(text, { chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', from = 'first', settle = 5, rate = 45, seed = 3, cursor = '_' } = {}) {
  const n = text.length;
  const order = stagger(1, { from, seed });
  const rank = [...text].map((_, i) => order(null, i, n));
  const max = Math.max(0, ...rank);
  return {
    text, reveal: 0,
    /** The visible string at a given time (hidden characters are spaces). */
    value(time = 0) {
      const bucket = Math.floor(time / rate);
      const front = this.reveal * (max + settle + 1);
      let out = '', last = -1;
      for (let i = 0; i < n; i++) {
        const d = front - rank[i], ch = text[i];
        if (ch === '\n') { out += ch; continue; }
        if (d <= 0) { out += ' '; continue; }
        if (d >= settle || ch === ' ') { out += ch; continue; }
        out += chars[Math.floor(hash(seed * 97 + i, bucket) * chars.length)];
        last = i;
      }
      // A typing cursor after the churn, when revealing left to right.
      if (cursor && from === 'first' && last >= 0 && last + 1 < n && text[last + 1] !== '\n') out = out.slice(0, last + 1) + cursor + out.slice(last + 2);
      return out;
    },
    draw(s, x, y, time) { s.text(x, y, this.value(time)); },
  };
}
