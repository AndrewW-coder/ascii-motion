// A character grid to draw on. Two layers per cell:
//   ink   0..1 density, turned into a character through a ramp when rendered
//   glyph an explicit character that overrides the ramp (text, directional strokes, ...)
//   color an optional CSS colour per cell ('' = the renderer's default foreground)
// Coordinates are in cells. Cells are taller than wide (aspect = cell height / cell width, ~2),
// so drawing helpers that need round shapes take that into account.

export const RAMPS = {
  classic: ' .:-=+*#%@',
  soft: " .'`^,:;-~=+*#",
  dots: ' .oO@',
  binary: ' #',
  blocks: ' ░▒▓█', // opt-in, not 7-bit ASCII
};

export class Surface {
  constructor(cols, rows, aspect = 2) {
    this.cols = cols;
    this.rows = rows;
    this.aspect = aspect;
    this.ink = new Float32Array(cols * rows);
    this.glyph = new Array(cols * rows).fill('');
    this.color = new Array(cols * rows).fill('');
    this.colored = false; // true once any cell has a colour, so plain renderers can skip the work
    this.ramp = RAMPS.classic;
  }

  clear() {
    this.ink.fill(0);
    this.glyph.fill('');
    if (this.colored) { this.color.fill(''); this.colored = false; }
    return this;
  }

  inside(x, y) { return x >= 0 && y >= 0 && x < this.cols && y < this.rows; }

  /** Add ink to one cell (integer coordinates). */
  add(x, y, v) {
    x = Math.round(x); y = Math.round(y);
    if (this.inside(x, y)) this.ink[y * this.cols + x] += v;
  }

  /** Set a cell's ink to the max of what's there and v. */
  max(x, y, v) {
    x = Math.round(x); y = Math.round(y);
    if (!this.inside(x, y)) return;
    const i = y * this.cols + x;
    if (v > this.ink[i]) this.ink[i] = v;
  }

  /**
   * Sub-cell splat: spread ink over the 4 cells around a fractional point (bilinear weights).
   * This is what makes a slow ease tail glide instead of hopping a whole cell at a time:
   * the brightness slides from one cell to the next as the point moves between them.
   */
  splat(x, y, v = 1) {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    this.add(x0, y0, v * (1 - fx) * (1 - fy));
    this.add(x0 + 1, y0, v * fx * (1 - fy));
    this.add(x0, y0 + 1, v * (1 - fx) * fy);
    this.add(x0 + 1, y0 + 1, v * fx * fy);
  }

  /** Put a character (overrides ink), optionally coloured. Spaces in strings are transparent. */
  put(x, y, ch, color) {
    x = Math.round(x); y = Math.round(y);
    if (!this.inside(x, y)) return;
    const i = y * this.cols + x;
    this.glyph[i] = ch;
    if (color !== undefined) this.setColor(i, color);
  }

  /** Colour one cell by index ('' resets it to the default). */
  setColor(i, color) {
    if (color) this.colored = true;
    this.color[i] = color;
  }

  text(x, y, str, align = 'left') {
    if (align === 'center') x -= Math.floor(str.length / 2);
    else if (align === 'right') x -= str.length;
    for (let k = 0; k < str.length; k++) if (str[k] !== ' ') this.put(x + k, y, str[k]);
  }

  /**
   * Fill every cell from a function f(u, v) -> ink, where (u, v) are aspect-corrected:
   * one unit is one cell width in both directions, so circles come out round.
   */
  field(f, mode = 'max') {
    const { cols, rows, aspect, ink } = this;
    for (let y = 0, i = 0; y < rows; y++) {
      const v = y * aspect;
      for (let x = 0; x < cols; x++, i++) {
        const a = f(x, v, x, y);
        if (!a) continue;
        if (mode === 'add') ink[i] += a;
        else if (a > ink[i]) ink[i] = a;
      }
    }
  }

  /** Render to a string: glyphs win, otherwise ink through the ramp. */
  toString(ramp = this.ramp) {
    const { cols, rows, ink, glyph } = this;
    const last = ramp.length - 1;
    let out = '';
    for (let y = 0, i = 0; y < rows; y++) {
      let line = '';
      for (let x = 0; x < cols; x++, i++) {
        const g = glyph[i];
        if (g) { line += g; continue; }
        const v = ink[i];
        line += v <= 0 ? ' ' : ramp[v >= 1 ? last : Math.round(v * last)];
      }
      out += line + (y < rows - 1 ? '\n' : '');
    }
    return out;
  }
}
