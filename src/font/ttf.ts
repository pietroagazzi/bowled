import { ASCENT, DESCENT, EM, LINE, advance, bearing, coverage, glyph, glyphRow } from './glyphs.ts';

/**
 * Builds a TrueType font from the bitmap table, in memory.
 *
 * Why: the browser lays out, wraps, hit-tests and selects text with *this* font, so
 * every advance is a whole number of OLED cells and DOM text lines up with the dots
 * by construction. Glyphs are composites of a single round "dot" outline, so print,
 * forced-colors and non-canvas contexts still get a dotted typeface.
 */

const U = 12; // font units per cell (EM * U = 96; x in 0..60, y in -24..108 fit in signed int8)

/** Big-endian bytes in a buffer that grows by doubling. */
class Writer {
  private buf: Uint8Array;
  length = 0;

  constructor(cap = 256) {
    this.buf = new Uint8Array(cap);
  }

  /** The bytes written so far (a view: valid until the next write). */
  get bytes(): Uint8Array {
    return this.buf.subarray(0, this.length);
  }

  private room(n: number): Uint8Array {
    if (this.length + n > this.buf.length) {
      const grown = new Uint8Array(Math.max(this.buf.length * 2, this.length + n));
      grown.set(this.bytes);
      this.buf = grown;
    }
    return this.buf;
  }

  u8(...v: number[]): this {
    const b = this.room(v.length);
    for (const x of v) b[this.length++] = x;
    return this;
  }
  u16(...v: number[]): this {
    const b = this.room(v.length * 2);
    for (const x of v) {
      b[this.length++] = x >> 8;
      b[this.length++] = x;
    }
    return this;
  }
  u32(...v: number[]): this {
    const b = this.room(v.length * 4);
    for (const x of v) {
      b[this.length++] = x >>> 24;
      b[this.length++] = x >>> 16;
      b[this.length++] = x >>> 8;
      b[this.length++] = x;
    }
    return this;
  }
  str(s: string): this {
    const b = this.room(s.length);
    for (let i = 0; i < s.length; i++) b[this.length++] = s.charCodeAt(i);
    return this;
  }
  raw(data: Uint8Array): this {
    this.room(data.length).set(data, this.length);
    this.length += data.length;
    return this;
  }
  /** One component of a composite glyph (6 bytes: signed int8 x, y offsets). */
  part(flags: number, x: number, y: number): void {
    const b = this.room(6),
      o = this.length;
    b[o] = 0;
    b[o + 1] = flags;
    b[o + 2] = 0;
    b[o + 3] = 1;
    b[o + 4] = x & 0xff;
    b[o + 5] = y & 0xff;
    this.length += 6;
  }
  pad(n: number): this {
    const end = Math.ceil(this.length / n) * n;
    this.room(end - this.length).fill(0, this.length, end);
    this.length = end;
    return this;
  }
}

let dotBytes: Uint8Array | null = null;
let shared: { chars: string[]; cmap: Writer; cmapLen: number } | null = null;

function sharedTables(): { chars: string[]; cmap: Writer; cmapLen: number } {
  if (shared) return shared;
  const chars = coverage();
  if (!chars.includes(' ')) {
    chars.push(' ');
    chars.sort((a, b) => a.charCodeAt(0) - b.charCodeAt(0));
  }
  // cmap format 4: one segment per run of consecutive code points
  const segs: [number, number, number][] = [];
  chars.forEach((ch, i) => {
    const c = ch.charCodeAt(0),
      last = segs[segs.length - 1];
    if (last && last[1] === c - 1) last[1] = c;
    else segs.push([c, c, i + 2]);
  });
  segs.push([0xffff, 0xffff, 0]);
  const n = segs.length,
    log = Math.floor(Math.log2(n)),
    sr = 2 * 2 ** log;
  const cmap = new Writer(28 + n * 8)
    .u16(0, 1, 3, 1)
    .u32(12)
    .u16(4, 16 + n * 8, 0, n * 2, sr, log, n * 2 - sr);
  for (const s of segs) cmap.u16(s[1]);
  cmap.u16(0);
  for (const s of segs) cmap.u16(s[0]);
  for (const s of segs) cmap.u16(s[0] === 0xffff ? 1 : s[2] - s[0]);
  for (let i = 0; i < n; i++) cmap.u16(0);
  const cmapLen = cmap.length;
  cmap.pad(4);
  return (shared = { chars, cmap, cmapLen });
}

/** One circle: 8 on-curve and 8 off-curve points, origin at the cell's lower left. */
function dotGlyph(): Uint8Array {
  if (dotBytes) return dotBytes;
  const w = new Writer(128);
  const r = U * 0.42,
    c = U / 2,
    n = 16;
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = (-i / n) * Math.PI * 2;
    const k = i % 2 ? r / Math.cos(Math.PI / 8) : r;
    pts.push([Math.round(c + Math.cos(a) * k), Math.round(c + Math.sin(a) * k)]);
  }
  const xs = pts.map((p) => p[0]),
    ys = pts.map((p) => p[1]);
  w.u16(1, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), n - 1, 0);
  for (let i = 0; i < n; i++) w.u8(i % 2 ? 0 : 1);
  for (const axis of [xs, ys]) axis.forEach((v, i) => w.u16(v - (i ? axis[i - 1] : 0)));
  return (dotBytes = w.pad(4).bytes.slice());
}

export function buildFont(family: string, bold: boolean, mono: boolean): Uint8Array {
  const { chars, cmap, cmapLen } = sharedTables();
  const numGlyphs = chars.length + 2; // .notdef, dot, …
  const inset = Math.round(U * 0.08);

  const glyf = new Writer(bold ? 56000 : 38000);
  const loca = new Writer((numGlyphs + 1) * 2).u16(0, 0); // .notdef is empty; short format (offset / 2)
  const hmtx = new Writer(numGlyphs * 4).u16(6 * U, 0).u16(U, 0);
  glyf.raw(dotGlyph());
  loca.u16(glyf.length >> 1);

  const rows = new Uint8Array(LINE);
  let maxComponents = 0,
    maxAdvance = 6 * U;
  for (const ch of chars) {
    const g = glyph(ch)!;
    const adv = advance(g, bold, mono) * U;
    maxAdvance = Math.max(maxAdvance, adv);
    const bx = bearing(g, mono);
    let n = 0,
      left = 6,
      right = 0,
      top = LINE,
      bottom = 0;
    for (let y = 0; y < LINE; y++) {
      const row = (rows[y] = glyphRow(g, y, bold));
      if (!row) continue;
      top = Math.min(top, y);
      bottom = y;
      for (let x = 0; x < 6; x++)
        if (row & (32 >> x)) {
          n++;
          if (x < left) left = x;
          if (x > right) right = x;
        }
    }
    if (n) {
      maxComponents = Math.max(maxComponents, n);
      const xMin = (bx + left) * U + inset;
      glyf.u16(-1, xMin, (ASCENT - 1 - bottom) * U + inset, (bx + right + 1) * U - inset, (ASCENT - top) * U - inset);
      // ARGS_ARE_XY_VALUES | MORE_COMPONENTS (byte offsets)
      for (let y = top; y <= bottom; y++)
        for (let x = left; x <= right; x++)
          if (rows[y] & (32 >> x)) glyf.part(--n ? 0x22 : 0x02, (bx + x) * U, (ASCENT - 1 - y) * U);
      glyf.pad(4);
      hmtx.u16(adv, xMin);
    } else hmtx.u16(adv, 0);
    loca.u16(glyf.length >> 1);
  }

  const asc = ASCENT * U,
    desc = DESCENT * U;
  const head = new Writer(56)
    .u32(0x10000, 0x10000, 0, 0x5f0f3cf5)
    .u16(3, EM * U)
    .u32(0, 0, 0, 0)
    .u16(0, -desc, maxAdvance, asc, bold ? 1 : 0, 8, 2, 0, 0);
  const hhea = new Writer(36)
    .u32(0x10000)
    .u16(asc, -desc, 0, maxAdvance, 0, 0, maxAdvance, 1, 0, 0, 0, 0, 0, 0, 0, numGlyphs);
  const maxp = new Writer(32)
    .u32(0x10000)
    .u16(numGlyphs, 16, 1, 16 * maxComponents, maxComponents, 2, 0, 0, 0, 0, 0, 0, maxComponents, 1);
  const os2 = new Writer(96)
    .u16(4, 5 * U, bold ? 700 : 400, 5, 0, U * 4, U * 4, 0, U, U * 4, U * 4, 0, U * 3, U, U * 4, 0)
    .u8(2, 0, 0, mono ? 9 : 0, 0, 0, 0, 0, 0, 0)
    .u32(3, 0, 0, 0)
    .str('OLED')
    .u16(
      (bold ? 0x20 : 0x40) | 0x80,
      chars[0].charCodeAt(0),
      chars[chars.length - 1].charCodeAt(0),
      asc,
      -desc,
      0,
      asc,
      desc,
    )
    .u32(1, 0)
    .u16(5 * U, 7 * U, 0, 32, 1);
  const post = new Writer(32)
    .u32(0x30000, 0)
    .u16(-U, U)
    .u32(mono ? 1 : 0, 0, 0, 0, 0);

  const style = bold ? 'Bold' : 'Regular';
  const names: [number, string][] = [
    [1, family],
    [2, style],
    [4, `${family} ${style}`],
    [6, `${family.replace(/\W/g, '')}-${style}`],
  ];
  const name = new Writer(128).u16(0, names.length, 6 + 12 * names.length);
  let off = 0;
  for (const [id, s] of names) {
    name.u16(3, 1, 0x409, id, s.length * 2, off);
    off += s.length * 2;
  }
  for (const [, s] of names) for (const c of s) name.u16(c.charCodeAt(0));

  const tables: [string, Writer][] = [
    ['OS/2', os2],
    ['cmap', cmap],
    ['glyf', glyf],
    ['head', head],
    ['hhea', hhea],
    ['hmtx', hmtx],
    ['loca', loca],
    ['maxp', maxp],
    ['name', name],
    ['post', post],
  ];
  const t = tables.length;
  let total = 12 + t * 16;
  const lengths = tables.map(([tag, w]) => {
    const len = tag === 'cmap' ? cmapLen : w.length;
    total += w.pad(4).length;
    return len;
  });
  const out = new Writer(total).u32(0x10000).u16(t, 128, 3, t * 16 - 128);
  let offset = 12 + t * 16;
  tables.forEach(([tag, w], idx) => {
    const b = w.bytes;
    let sum = 0;
    for (let i = 0; i < b.length; i += 4)
      sum = (sum + ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3])) >>> 0;
    out.str(tag).u32(sum, offset, lengths[idx]);
    offset += b.length;
  });
  for (const [, w] of tables) out.raw(w.bytes);
  return out.bytes;
}

export const FAMILY = 'Bowled Sans';
export const FAMILY_MONO = 'Bowled Mono';

const faces: Promise<unknown>[] = [];

/** Registers one face (regular or bold, proportional or mono), once per document. */
export function loadFace(mono: boolean, bold: boolean): Promise<unknown> {
  return (faces[+mono * 2 + +bold] ??= (() => {
    const family = mono ? FAMILY_MONO : FAMILY;
    const face = new FontFace(family, buildFont(family, bold, mono) as BufferSource, { weight: bold ? '700' : '400' });
    document.fonts.add(face);
    return face.load();
  })());
}

/**
 * Registers the regular and bold faces of a family, once per document. The faces are usable
 * as soon as this returns, so the first layout already has the right metrics.
 */
export function loadFonts(mono = false): Promise<unknown> {
  return Promise.all([loadFace(mono, false), loadFace(mono, true)]);
}
