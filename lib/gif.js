// A small animated GIF encoder (GIF89a, LZW), no dependencies. Works anywhere: it only turns
// palette-indexed frames into bytes. Quantizing pixels to a palette is the caller's job.

/**
 * @param {object} o
 *   width, height
 *   palette  [[r, g, b], ...] up to 256 colours
 *   frames   Uint8Array of palette indices per frame (width * height each)
 *   delays   centiseconds per frame (number or array)
 *   loop     0 = forever (default), n = play n extra times, false = play once
 * @returns {Uint8Array}
 */
export function encodeGIF({ width, height, palette, frames, delays = 5, loop = 0 }) {
  if (!frames.length) throw new Error('no frames');
  if (palette.length > 256) throw new Error('palette has more than 256 colours');
  let bits = 1;
  while (1 << bits < palette.length) bits++;
  const out = new ByteWriter();
  out.str('GIF89a');
  out.u16(width); out.u16(height);
  out.byte(0x80 | (7 << 4) | (bits - 1)); // global colour table, 8-bit colour resolution
  out.byte(0); out.byte(0);
  for (let k = 0; k < 1 << bits; k++) { const c = palette[k] ?? [0, 0, 0]; out.byte(c[0]); out.byte(c[1]); out.byte(c[2]); }
  if (loop !== false) { // NETSCAPE2.0 looping extension
    out.bytes([0x21, 0xff, 0x0b]); out.str('NETSCAPE2.0'); out.bytes([3, 1]); out.u16(loop); out.byte(0);
  }
  const minCode = Math.max(2, bits);
  frames.forEach((px, f) => {
    const delay = Array.isArray(delays) ? delays[f] : delays;
    out.bytes([0x21, 0xf9, 4, 0x04]); out.u16(Math.round(delay)); out.bytes([0, 0]); // graphic control: keep, delay
    out.byte(0x2c); out.u16(0); out.u16(0); out.u16(width); out.u16(height); out.byte(0); // image, no local table
    out.byte(minCode);
    const data = lzw(px, minCode);
    for (let i = 0; i < data.length; i += 255) { const n = Math.min(255, data.length - i); out.byte(n); out.bytes(data.subarray(i, i + n)); }
    out.byte(0);
  });
  out.byte(0x3b);
  return out.result();
}

/** Variable-width LZW as GIF wants it: LSB-first codes, clear code, end code, 12-bit cap. */
export function lzw(indices, minCode) {
  const clear = 1 << minCode, eoi = clear + 1;
  let size = minCode + 1, next = eoi + 1;
  const dict = new Map();
  const out = new ByteWriter();
  let acc = 0, nbits = 0;
  const emit = (code) => {
    acc |= code << nbits; nbits += size;
    while (nbits >= 8) { out.byte(acc & 0xff); acc >>>= 8; nbits -= 8; }
  };
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i], key = (prefix << 8) | k;
    const hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next < 4096) {
      if (next >= 1 << size && size < 12) size++; // grows in step with the decoder
      dict.set(key, next++);
    } else {
      emit(clear);
      dict.clear(); size = minCode + 1; next = eoi + 1;
    }
    prefix = k;
  }
  emit(prefix);
  if (next >= 1 << size && size < 12) size++;
  emit(eoi);
  if (nbits > 0) out.byte(acc & 0xff);
  return out.result();
}

class ByteWriter {
  constructor() { this.buf = new Uint8Array(1 << 16); this.n = 0; }
  grow(k) { if (this.n + k <= this.buf.length) return; const b = new Uint8Array(Math.max(this.buf.length * 2, this.n + k)); b.set(this.buf); this.buf = b; }
  byte(v) { this.grow(1); this.buf[this.n++] = v; }
  bytes(a) { this.grow(a.length); this.buf.set(a, this.n); this.n += a.length; }
  u16(v) { this.byte(v & 0xff); this.byte((v >> 8) & 0xff); }
  str(s) { for (const c of s) this.byte(c.charCodeAt(0)); }
  result() { return this.buf.slice(0, this.n); }
}
