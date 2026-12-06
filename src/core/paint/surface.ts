import { LINE, advance, bearing, glyph, derive, type Glyph, type Drawn } from '../../font/glyphs.ts';
import { BAYER, fade, type Ink } from './ink.ts';

export interface Clip {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The part two clips have in common. */
export const meet = (a: Clip, b: Clip): Clip => ({
  x0: Math.max(a.x0, b.x0),
  y0: Math.max(a.y0, b.y0),
  x1: Math.min(a.x1, b.x1),
  y1: Math.min(a.y1, b.y1),
});

export interface TextOptions {
  scale?: number;
  bold?: boolean;
  mono?: boolean;
  italic?: boolean;
}
export interface FillOptions {
  radius?: number;
  shade?: number;
}
export interface FrameOptions {
  radius?: number;
  dash?: number;
  phase?: number;
}
export interface CircleOptions {
  filled?: boolean;
}
export interface SurfaceState {
  clip?: Clip;
  alpha?: number;
  ox?: number;
  oy?: number;
}

/** Pre-scaled glyph masks, as coverage 0-255. */
export interface Mask {
  w: number;
  h: number;
  bx: number;
  data: Uint8Array;
  /** Rows `top` to `bottom - 1` hold all the coverage: most glyphs leave the rows above and below empty. */
  top: number;
  bottom: number;
}
const masks = new Map<string, Mask>();

export function glyphMask(ch: string, scale: number, bold: boolean, italic: boolean): Mask | null {
  const key = ch + scale + (bold ? 'b' : '') + (italic ? 'i' : '');
  const hit = masks.get(key);
  if (hit) return hit;
  const g = glyph(ch);
  if (!g) return null;
  const m = styledMask(g, scale, bold, italic);
  if (masks.size > 4000) masks.clear();
  masks.set(key, m);
  return m;
}

/** The squared 5×7 bitmap, with bold and italic derived from it by rule. */
function styledMask(g: Glyph, scale: number, bold: boolean, italic: boolean): Mask {
  if (scale === 1 && bold && g.bold) {
    const w = g.w + 1,
      data = new Uint8Array(w * LINE);
    for (let y = 0; y < LINE; y++) {
      const row = g.bold[y];
      for (let x = 0; x < w; x++) if (row & (32 >> x)) data[y * w + x] = 255;
    }
    const base: Drawn = { w, data };
    const d = italic ? derive(base, 1, false, true, advance(g, true, false)) : base;
    return rows({ w: d.w, h: LINE, bx: bearing(g, true), data: d.data, top: 0, bottom: LINE });
  }
  const base = square(g, scale);
  const d = bold || italic ? derive(base, scale, bold, italic, advance(g, bold, false) * scale) : base;
  return rows({ w: d.w, h: LINE * scale, bx: bearing(g, true) * scale, data: d.data, top: 0, bottom: LINE * scale });
}

/** Narrows `top` and `bottom` to the rows that have coverage. */
function rows(m: Mask): Mask {
  const { w, h, data } = m;
  let top = h,
    bottom = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (data[y * w + x]) {
        top = Math.min(top, y);
        bottom = y + 1;
        break;
      }
  m.top = Math.min(top, bottom);
  m.bottom = bottom;
  return m;
}

/** The 5×7 bitmap scaled up as solid `scale × scale` blocks. */
function square(g: Glyph, scale: number): Drawn {
  const w = g.w * scale,
    h = LINE * scale,
    data = new Uint8Array(w * h);
  for (let y = 0; y < LINE; y++) {
    const row = g.rows[y];
    if (!row) continue;
    for (let x = 0; x < g.w; x++)
      if (row & (16 >> x))
        for (let dy = 0; dy < scale; dy++)
          data.fill(255, (y * scale + dy) * w + x * scale, (y * scale + dy) * w + (x + 1) * scale);
  }
  return { w, data };
}

/**
 * The framebuffer: one byte of light per OLED pixel, plus a small drawing API in cell
 * coordinates. Everything is clipped to `clip` and offset by `ox, oy`.
 */
export class Surface {
  w = 0;
  h = 0;
  buf = new Uint8Array(0);
  ox = 0;
  oy = 0;
  alpha = 1;
  clip: Clip = { x0: 0, y0: 0, x1: 0, y1: 0 };
  /** Milliseconds until a painter wants another frame; Infinity = static. */
  next = Infinity;
  /** True when the user asked for reduced motion. */
  still = false;
  private levels = 256;
  private snap: Uint8Array | null = null;
  private buf32: Uint32Array | null = null;
  private dLut: Uint8Array | null = null;

  /** Grey levels of the panel. Below 256 shades are dithered, while text and lines snap to a level. */
  get tones(): number {
    return this.levels;
  }
  set tones(n: number) {
    n = Math.min(256, Math.max(2, Math.round(n)));
    this.levels = n;
    if (n > 255) {
      this.snap = this.dLut = null;
      return;
    }
    const step = 255 / (n - 1),
      inv = (n - 1) / 255;
    const snap = (this.snap = new Uint8Array(256));
    const lut = (this.dLut = new Uint8Array(16384));
    for (let v = 0; v < 256; v++) {
      const sv = (snap[v] = v ? Math.round(Math.max(1, Math.round(v / step)) * step) : 0),
        base = v << 6;
      if (sv === v) lut.fill(v, base, base + 64);
      else for (let b = 0; b < 64; b++) lut[base + b] = Math.round(((v * inv + (b + 0.5) / 64) | 0) * step);
    }
  }

  /** Dithers everything that is not on a level yet. `dx, dy` scroll the pattern with the page. */
  dither(dx = 0, dy = 0): void {
    const { buf, w, h, dLut } = this;
    if (!dLut) return;
    const w32 = this.buf32?.buffer === buf.buffer && buf.byteOffset === 0 ? this.buf32 : null;
    for (let y = 0, i = 0; y < h; y++) {
      const row = ((y + dy) & 7) << 3;
      for (let j = 0; j < 8; j++) bRow[j] = BAYER[row | ((j + dx) & 7)];
      let x = 0;
      if (w32) {
        while (x < w && i & 3) {
          buf[i] = dLut[(buf[i] << 6) | bRow[x & 7]];
          x++;
          i++;
        }
        for (let k = i >> 2; x <= w - 4; x += 4, i += 4, k++) {
          const word = w32[k];
          if (word === 0 || word === 0xffffffff) continue;
          const b = x & 7;
          buf[i] = dLut[(buf[i] << 6) | bRow[b]];
          buf[i + 1] = dLut[(buf[i + 1] << 6) | bRow[(b + 1) & 7]];
          buf[i + 2] = dLut[(buf[i + 2] << 6) | bRow[(b + 2) & 7]];
          buf[i + 3] = dLut[(buf[i + 3] << 6) | bRow[(b + 3) & 7]];
        }
      }
      for (; x < w; x++, i++) buf[i] = dLut[(buf[i] << 6) | bRow[x & 7]];
    }
  }

  resize(w: number, h: number): this {
    this.w = w;
    this.h = h;
    this.buf = lightBuffer(w * h);
    this.buf32 = new Uint32Array(this.buf.buffer);
    return this.reset();
  }

  reset(): this {
    this.ox = this.oy = 0;
    this.alpha = 1;
    this.clip = { x0: 0, y0: 0, x1: this.w, y1: this.h };
    return this;
  }

  clear(): this {
    this.buf.fill(0);
    this.next = Infinity;
    return this.reset();
  }

  /** Runs `fn` with temporary clip, alpha or origin, restoring the previous state afterwards. */
  with(state: SurfaceState, fn: (s: Surface) => void): this {
    const { clip, alpha, ox, oy } = this;
    if (state.clip !== undefined) this.clip = state.clip;
    if (state.alpha !== undefined) this.alpha = state.alpha;
    if (state.ox !== undefined) this.ox = state.ox;
    if (state.oy !== undefined) this.oy = state.oy;
    try {
      fn(this);
    } finally {
      this.clip = clip;
      this.alpha = alpha;
      this.ox = ox;
      this.oy = oy;
    }
    return this;
  }

  /** Asks for another frame in `ms`; ignored with reduced motion unless forced. */
  again(ms = 0, force = false): this {
    if (ms < this.next && (force || !this.still)) this.next = ms;
    return this;
  }

  px(x: number, y: number, c: Ink): this {
    const i = this.at(x, y);
    if (i >= 0) this.blend(i, c);
    return this;
  }

  /** Buffer index of a cell after offset and clipping, or -1 when it is clipped away. */
  private at(x: number, y: number): number {
    x = (x + this.ox) | 0;
    y = (y + this.oy) | 0;
    const k = this.clip;
    return x >= k.x0 && x < k.x1 && y >= k.y0 && y < k.y1 ? y * this.w + x : -1;
  }

  /** Light currently at a pixel, 0-255. */
  get(x: number, y: number): number {
    x = (x + this.ox) | 0;
    y = (y + this.oy) | 0;
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.buf[y * this.w + x] : 0;
  }

  private blend(i: number, c: Ink): void {
    const a = (c >> 8) * this.alpha,
      b = this.buf[i];
    if (a >= 255) this.buf[i] = c;
    else if (a > 0) this.buf[i] = b + ((c & 255) - b) * (a / 255) + 0.5;
  }

  /** Like blend, but stays crisp when the panel has few tones. */
  private etch(i: number, c: Ink): void {
    this.blend(i, c);
    if (this.snap) this.buf[i] = this.snap[this.buf[i]];
  }

  private dot(x: number, y: number, c: Ink): void {
    const i = this.at(x, y);
    if (i >= 0) this.etch(i, c);
  }

  rect(x: number, y: number, w: number, h: number, c: Ink): this {
    const a = (c >> 8) * this.alpha;
    if (a <= 0) return this;
    const k = this.clip;
    const x0 = Math.max(k.x0, x + this.ox),
      x1 = Math.min(k.x1, x + this.ox + w);
    const y0 = Math.max(k.y0, y + this.oy),
      y1 = Math.min(k.y1, y + this.oy + h);
    if (x1 <= x0) return this;
    const { buf, w: sw } = this,
      l = c & 255,
      cover = a / 255;
    for (let j = y0; j < y1; j++) {
      const o = j * sw;
      if (a >= 255) buf.fill(l, o + x0, o + x1);
      // `blend`, with what does not change along the row taken out
      else
        for (let i = o + x0, end = o + x1; i < end; i++) {
          const b = buf[i];
          buf[i] = b + (l - b) * cover + 0.5;
        }
    }
    return this;
  }

  /** Filled rectangle with rounded corners. `shade` 1 is lit from above and fades out downwards, -1 the opposite. */
  fill(x: number, y: number, w: number, h: number, c: Ink, { radius: r = 0, shade = 0 }: FillOptions = {}): this {
    if (r <= 0 && !shade) return this.rect(x, y, w, h, c);
    const j0 = Math.max(0, this.clip.y0 - (y + this.oy)),
      j1 = Math.min(h, this.clip.y1 - (y + this.oy));
    for (let j = j0; j < j1; j++) {
      const n = r > 0 ? inset(j, h, w, r) : 0,
        k = h > 1 ? j / (h - 1) : 0;
      this.rect(x + n, y + j, w - n * 2, 1, shade ? fade(c, 1 - (shade > 0 ? shade * k : -shade * (1 - k))) : c);
    }
    return this;
  }

  /** One-pixel outline, optionally dashed: `dash` lit pixels out of every `dash * 2`. */
  frame(
    x: number,
    y: number,
    w: number,
    h: number,
    c: Ink,
    { radius: r = 0, dash = 0, phase = 0 }: FrameOptions = {},
  ): this {
    if (w <= 0 || h <= 0) return this;
    const put = (i: number, j: number) => {
      if (!dash || (((i + j + phase) % (dash * 2)) + dash * 2) % (dash * 2) < dash) this.dot(x + i, y + j, c);
    };
    const half = Math.ceil(w / 2);
    // the insets of the row above, this row and the row below, each computed once
    let up = half,
      n = inset(0, h, w, r);
    for (let j = 0; j < h; j++) {
      const down = j < h - 1 ? inset(j + 1, h, w, r) : half;
      const end = Math.min(half, Math.max(n + 1, up, down));
      for (let i = n; i < end; i++) {
        put(i, j);
        if (w - 1 - i !== i) put(w - 1 - i, j);
      }
      up = n;
      n = down;
    }
    return this;
  }

  line(x0: number, y0: number, x1: number, y1: number, c: Ink): this {
    x0 = Math.round(x0);
    y0 = Math.round(y0);
    x1 = Math.round(x1);
    y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0),
      dy = -Math.abs(y1 - y0),
      sx = x0 < x1 ? 1 : -1,
      sy = y0 < y1 ? 1 : -1;
    let e = dx + dy;
    for (;;) {
      this.dot(x0, y0, c);
      if (x0 === x1 && y0 === y1) return this;
      const e2 = 2 * e;
      if (e2 >= dy) {
        e += dy;
        x0 += sx;
      }
      if (e2 <= dx) {
        e += dx;
        y0 += sy;
      }
    }
  }

  circle(cx: number, cy: number, r: number, c: Ink, { filled = false }: CircleOptions = {}): this {
    const n = Math.ceil(r);
    for (let y = -n; y <= n; y++)
      for (let x = -n; x <= n; x++) {
        const d = Math.sqrt(x * x + y * y);
        if (filled ? d <= r + 0.2 : Math.abs(d - r) < 0.5) this.px(cx + x, cy + y, c);
      }
    return this;
  }

  /** 1-bit bitmap, one integer per row, most significant of `w` bits on the left. */
  bits(x: number, y: number, rows: ArrayLike<number>, w: number, c: Ink, scale = 1): this {
    for (let j = 0; j < rows.length; j++)
      for (let i = 0; i < w; i++)
        if (rows[j] & (1 << (w - 1 - i))) this.rect(x + i * scale, y + j * scale, scale, scale, c);
    return this;
  }

  /** Draws one built-in glyph; `x, y` is the top left of its 12-row line box. */
  char(ch: string, x: number, y: number, c: Ink, o: TextOptions = {}): this {
    const m = glyphMask(ch, o.scale ?? 1, !!o.bold, !!o.italic);
    if (m) this.mask(m, x + (o.mono ? m.bx : 0), y, c);
    return this;
  }

  /** Draws a glyph mask resolved beforehand (see `glyphMask`): text that is painted every frame skips the lookup. */
  mask(m: Mask, x: number, y: number, c: Ink): this {
    const a = (c >> 8) * this.alpha;
    if (a <= 0) return this;
    x += this.ox;
    y += this.oy;
    const k = this.clip;
    if (x >= k.x1 || y >= k.y1 || x + m.w <= k.x0 || y + m.h <= k.y0) return this;
    const x0 = Math.max(0, k.x0 - x),
      x1 = Math.min(m.w, k.x1 - x);
    const { buf, w: sw, snap } = this,
      { data, w: mw } = m,
      v = snap ? snap[c & 255] : c & 255,
      opaque = a >= 255;
    for (let j = Math.max(m.top, k.y0 - y), end = Math.min(m.bottom, k.y1 - y); j < end; j++) {
      const dst = (y + j) * sw + x,
        src = j * mw;
      for (let i = x0; i < x1; i++) {
        const d = data[src + i];
        if (!d) continue;
        if (d === 255 && opaque) buf[dst + i] = v;
        else this.etch(dst + i, d === 255 ? c : fade(c, d / 255));
      }
    }
    return this;
  }

  /** Draws a string with the built-in font and returns its width in pixels. */
  text(s: string, x: number, y: number, c: Ink, o: TextOptions = {}): number {
    const start = x;
    for (let ch of s) {
      let g = glyph(ch);
      if (!g) g = glyph((ch = '□'))!;
      this.char(ch, x, y, c, o);
      x += advance(g, !!o.bold, !!o.mono) * (o.scale ?? 1);
    }
    return x - start;
  }

  /** Copies inks, honouring their coverage. */
  image(x: number, y: number, w: number, h: number, data: Uint16Array): this {
    x += this.ox;
    y += this.oy;
    const k = this.clip;
    const x0 = Math.max(0, k.x0 - x),
      x1 = Math.min(w, k.x1 - x);
    const y0 = Math.max(0, k.y0 - y),
      y1 = Math.min(h, k.y1 - y);
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) this.blend((y + j) * this.w + x + i, data[j * w + i]);
    return this;
  }

  /** Copies plain light, row by row: the fast way to show a computed picture. */
  blit(x: number, y: number, w: number, h: number, light: Uint8Array): this {
    x += this.ox;
    y += this.oy;
    const k = this.clip,
      { buf, alpha } = this;
    const x0 = Math.max(0, k.x0 - x),
      x1 = Math.min(w, k.x1 - x);
    const y0 = Math.max(0, k.y0 - y),
      y1 = Math.min(h, k.y1 - y);
    if (x1 <= x0) return this;
    for (let j = y0; j < y1; j++) {
      const o = (y + j) * this.w + x;
      if (alpha >= 1) buf.set(light.subarray(j * w + x0, j * w + x1), o + x0);
      else for (let i = x0; i < x1; i++) buf[o + i] += (light[j * w + i] - buf[o + i]) * alpha + 0.5;
    }
    return this;
  }

  /** Like blit, but black leaves what is already there, unless `solid` marks it as part of the picture. */
  cover(x: number, y: number, w: number, h: number, light: Uint8Array, solid?: Uint8Array): this {
    x += this.ox;
    y += this.oy;
    const k = this.clip,
      { buf, alpha } = this;
    const x0 = Math.max(0, k.x0 - x),
      x1 = Math.min(w, k.x1 - x);
    const y0 = Math.max(0, k.y0 - y),
      y1 = Math.min(h, k.y1 - y);
    for (let j = y0; j < y1; j++)
      for (let i = x0, o = (y + j) * this.w + x + x0, q = j * w + x0; i < x1; i++, o++, q++) {
        const v = light[q];
        if (v || solid?.[q]) buf[o] = alpha >= 1 ? v : buf[o] + (v - buf[o]) * alpha + 0.5;
      }
    return this;
  }

  /** Uses the coverage of some inks as a stencil for a flat one. */
  stencil(x: number, y: number, w: number, h: number, data: Uint16Array, c: Ink): this {
    // A dot is lit or not: half-lit edges make any typeface look out of focus on the lattice.
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (data[j * w + i] >> 8 > 127) this.dot(x + i, y + j, c);
    return this;
  }
}

/** Zeroed bytes whose storage is a whole number of 32-bit words (see BowledDisplay.present). */
export const lightBuffer = (n: number): Uint8Array<ArrayBuffer> => new Uint8Array(new ArrayBuffer((n + 3) & ~3), 0, n);

const bRow = new Uint8Array(8);

function inset(j: number, h: number, w: number, r: number): number {
  r = Math.min(r, w >> 1, h >> 1);
  const d = Math.min(j, h - 1 - j);
  if (d >= r) return 0;
  const t = r - d - 0.5;
  return Math.round(r - Math.sqrt(Math.max(0, r * r - t * t)));
}

/** Width in pixels of a string set in the built-in font. */
export function measure(s: string, o: TextOptions = {}): number {
  let w = 0;
  for (const ch of s) w += advance(glyph(ch) ?? glyph('□')!, !!o.bold, !!o.mono);
  return w * (o.scale ?? 1);
}
