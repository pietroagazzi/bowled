import { ASCENT, LINE, boldBy, onGlyphChange } from './font/glyphs.ts';
import { advanceOf, drawable, mask } from './font/face.ts';
import { gfxDrawable, gfxGlyph, gfxRuns, type GFXfont } from './font/gfx.ts';
import { INVERSE, WHITE, type Color } from './color.ts';
import { rasterize, type ImageStyle } from './image.ts';
import type { Space } from './space/space.ts';

export interface TextStyle {
  bold?: boolean;
  /** Every character as wide as the widest. */
  mono?: boolean;
}

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** With only one of `width` and `height`, the other follows the proportions of the source. */
export interface ImageOptions extends Partial<ImageStyle> {
  width?: number;
  height?: number;
}

/** What `drawText` and `measureText` leave out comes from the current text size. The style is always the current one. */
export interface TextLayout {
  /** Lines are broken between words to fit it. A longer word sticks out. No limit by default. */
  width?: number;
  size?: number;
  /** Rows from one line to the next; by default 12 × `size`, or the `yAdvance` of the font × `size`. */
  lineHeight?: number;
}

export interface TextOptions extends TextLayout {
  /** The current text colour by default. */
  color?: Color;
  /** Whether `x` is the left edge, the middle or the right edge of every line; `left` by default. */
  align?: 'left' | 'center' | 'right';
}

export type Point = readonly [x: number, y: number];

/** How the light of a copied surface meets what is there. */
export type Blend = 'copy' | 'add' | 'lighten' | 'darken' | 'difference';

export interface SurfaceOptions {
  /** Each pixel becomes a block of this side. */
  scale?: number;
  /** Radians, clockwise about the middle of the copy. */
  angle?: number;
  /** Pixels of this light are not copied, as the black around a sprite. */
  key?: number;
  /** Opacity of the whole copy, 0-255. */
  alpha?: number;
  blend?: Blend;
  /** The part of the source to copy, as a frame of a sprite sheet. */
  from?: Bounds;
}

const BLENDS: Record<Blend, (under: number, over: number) => number> = {
  copy: (_, over) => over,
  add: (under, over) => Math.min(255, under + over),
  lighten: Math.max,
  darken: Math.min,
  difference: (under, over) => Math.abs(under - over),
};

/** Broken lines: the same paragraph is drawn again on every frame. */
const broken = new Map<string, string[]>();
onGlyphChange(() => broken.clear());
/** Tells fonts apart in the keys of `broken`. */
const fontIds = new WeakMap<GFXfont, number>();
let fontCount = 0;

/** The ends of the last `run`, kept here so that a row costs no allocation. */
let runFrom = 0,
  runTo = 0;

/**
 * The framebuffer and its drawing API, one byte of light per pixel. It follows Adafruit GFX,
 * without the limits of a microcontroller: greys, opacity, and colours default to white.
 * It needs no DOM, so it can also be drawn on in Node or in a worker.
 */
export class Surface {
  width = 0;
  height = 0;
  buffer = new Uint8Array(0);
  private clip = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private originX = 0;
  private originY = 0;
  private cursorX = 0;
  private cursorY = 0;
  private textSize = 1;
  private textColor: Color = WHITE;
  private textBackground: Color | null = null;
  private textStyle: TextStyle = {};
  private textWrap = true;
  private font: GFXfont | null = null;

  constructor(width = 0, height = 0) {
    this.allocate(width, height);
  }

  /** Gives the buffer a new size, blank. */
  protected allocate(width: number, height: number): void {
    this.width = Math.max(0, Math.round(width));
    this.height = Math.max(0, Math.round(height));
    this.buffer = lightBuffer(this.width * this.height);
    this.clearClip();
  }

  clearDisplay(): this {
    this.buffer.fill(0);
    return this.setCursor(0, 0);
  }

  /** Fills the whole clip area, wherever the origin is. */
  fillScreen(color: Color = WHITE): this {
    const { x0, y0, x1, y1 } = this.clip;
    return this.fillRect(x0 - this.originX, y0 - this.originY, x1 - x0, y1 - y0, color);
  }

  /** Nothing outside this rectangle is touched until `clearClip()`. */
  setClip(x: number, y: number, w: number, h: number): this {
    x = Math.round(x) + this.originX;
    y = Math.round(y) + this.originY;
    this.clip = {
      x0: Math.max(0, x),
      y0: Math.max(0, y),
      x1: Math.min(this.width, x + Math.round(w)),
      y1: Math.min(this.height, y + Math.round(h)),
    };
    return this;
  }

  clearClip(): this {
    this.clip = { x0: 0, y0: 0, x1: this.width, y1: this.height };
    return this;
  }

  /** Moves the point that drawing coordinates start from. */
  setOrigin(x: number, y: number): this {
    this.originX = Math.round(x);
    this.originY = Math.round(y);
    return this;
  }

  getOriginX(): number {
    return this.originX;
  }

  getOriginY(): number {
    return this.originY;
  }

  drawPixel(x: number, y: number, color: Color = WHITE): this {
    return this.drawFastHLine(x, y, 1, color);
  }

  /** Light at a pixel, 0-255; 0 outside the buffer. */
  getPixel(x: number, y: number): number {
    x = Math.round(x) + this.originX;
    y = Math.round(y) + this.originY;
    return x >= 0 && y >= 0 && x < this.width && y < this.height ? this.buffer[y * this.width + x] : 0;
  }

  /** Copies an area of the buffer, one byte per pixel, row by row: what `drawPixels` puts back. 0 outside the buffer. */
  getPixels(
    x: number,
    y: number,
    w: number,
    h: number,
    out = new Uint8Array(Math.round(w) * Math.round(h)),
  ): Uint8Array {
    w = Math.round(w);
    h = Math.round(h);
    x = Math.round(x) + this.originX;
    y = Math.round(y) + this.originY;
    const x0 = Math.max(0, -x),
      x1 = Math.min(w, this.width - x);
    out.fill(0, 0, w * h);
    if (x1 <= x0) return out;
    for (let j = Math.max(0, -y), end = Math.min(h, this.height - y); j < end; j++) {
      const row = (y + j) * this.width + x;
      out.set(this.buffer.subarray(row + x0, row + x1), j * w + x0);
    }
    return out;
  }

  /** Every other shape is made of these runs, so clipping and blending live here only. */
  drawFastHLine(x: number, y: number, w: number, color: Color = WHITE): this {
    x = Math.round(x) + this.originX;
    y = Math.round(y) + this.originY;
    const k = this.clip,
      x0 = Math.max(k.x0, x),
      x1 = Math.min(k.x1, x + Math.round(w));
    if (y < k.y0 || y >= k.y1 || x1 <= x0) return this;
    const buf = this.buffer,
      row = y * this.width,
      a = color >> 8,
      light = color & 255;
    if (color === INVERSE) for (let i = row + x0; i < row + x1; i++) buf[i] ^= 255;
    else if (a >= 255) buf.fill(light, row + x0, row + x1);
    else if (a > 0) for (let i = row + x0; i < row + x1; i++) buf[i] += ((light - buf[i]) * a) / 255 + 0.5;
    return this;
  }

  drawFastVLine(x: number, y: number, h: number, color: Color = WHITE): this {
    return this.fillRect(x, y, 1, h, color);
  }

  drawLine(x0: number, y0: number, x1: number, y1: number, color: Color = WHITE): this {
    // points at infinity have no line to draw
    if (!Number.isFinite(x0 + y0 + x1 + y1)) return this;
    x0 = Math.round(x0);
    y0 = Math.round(y0);
    x1 = Math.round(x1);
    y1 = Math.round(y1);
    const [top, bottom] = this.visible(Math.min(y0, y1), Math.abs(y1 - y0) + 1);
    for (let j = top; j < bottom; j++) {
      const y = Math.min(y0, y1) + j;
      if (run(x0, y0, x1, y1, y)) this.drawFastHLine(runFrom, y, runTo - runFrom + 1, color);
    }
    return this;
  }

  /** The outline of a closed shape through `points`. */
  drawPolygon(points: readonly Point[], color: Color = WHITE): this {
    return this.polygon(points, color, false);
  }

  /** Any closed shape, convex or not. Where it crosses itself, the even-odd rule applies. */
  fillPolygon(points: readonly Point[], color: Color = WHITE): this {
    return this.polygon(points, color, true);
  }

  private polygon(points: readonly Point[], color: Color, fill: boolean): this {
    if (!points.length || !points.flat().every(Number.isFinite)) return this;
    const whole = points.map(([x, y]) => [Math.round(x), Math.round(y)] as const),
      ys = whole.map(([, y]) => y),
      top = Math.min(...ys),
      [from, to] = this.visible(top, Math.max(...ys) - top + 1);
    for (let y = top + from; y < top + to; y++) {
      const spans: [number, number][] = [];
      whole.forEach(([x0, y0], i) => {
        const [x1, y1] = whole[(i + 1) % whole.length];
        if (run(x0, y0, x1, y1, y)) spans.push([runFrom, runTo]);
      });
      if (fill) {
        const inside = crossings(whole, y);
        for (let i = 0; i + 1 < inside.length; i += 2) spans.push([Math.ceil(inside[i]), Math.floor(inside[i + 1])]);
      }
      // merged, so that no pixel is drawn twice
      spans.sort((a, b) => a[0] - b[0]);
      let [left, right] = spans[0] ?? [0, -1];
      for (const [a, b] of spans) {
        if (a > right + 1) {
          this.drawFastHLine(left, y, right - left + 1, color);
          left = a;
        }
        right = Math.max(right, b);
      }
      this.drawFastHLine(left, y, right - left + 1, color);
    }
    return this;
  }

  /**
   * A slice of a disc, from the angle `start` clockwise to `end`, in radians; 0 points right. With
   * `inner`, a slice of a ring that leaves out that radius, as in a gauge.
   */
  fillArc(x: number, y: number, r: number, start: number, end: number, color: Color = WHITE, inner = -1): this {
    const turn = 2 * Math.PI,
      sweep = end - start >= turn ? turn : (((end - start) % turn) + turn) % turn;
    // an empty slice has no edge to draw either
    if (!sweep) return this;
    x = Math.round(x);
    y = Math.round(y);
    const n = Math.round(r);
    const [from, to] = this.visible(y - n, n * 2 + 1);
    for (let j = from - n; j < to - n; j++) {
      const half = halfChord(j, r, r),
        hole = Math.abs(j) <= Math.round(inner) ? halfChord(j, inner, inner) : -1,
        left = Math.max(-half, this.clip.x0 - this.originX - x),
        right = Math.min(half, this.clip.x1 - this.originX - x - 1);
      for (let i = left; i <= right; i++) {
        if (Math.abs(i) <= hole) continue;
        // the centre has no angle of its own: it is the tip of every slice
        const tip = !i && !j;
        if (tip || (((Math.atan2(j, i) - start) % turn) + turn) % turn <= sweep) this.drawPixel(x + i, y + j, color);
      }
    }
    return this;
  }

  /** Which of the rows `y` to `y + h` are within the clip area, counted from `y`; none of what is not a number. */
  private visible(y: number, h: number): [from: number, to: number] {
    const top = this.clip.y0 - this.originY - y,
      from = Math.max(0, top),
      to = Math.min(h, this.clip.y1 - this.originY - y);
    return Number.isSafeInteger(to) && to > from ? [from, to] : [0, 0];
  }

  fillRect(x: number, y: number, w: number, h: number, color: Color = WHITE): this {
    y = Math.round(y);
    const [from, to] = this.visible(y, Math.round(h));
    for (let j = from; j < to; j++) this.drawFastHLine(x, y + j, w, color);
    return this;
  }

  drawRect(x: number, y: number, w: number, h: number, color: Color = WHITE): this {
    return this.drawRoundRect(x, y, w, h, 0, color);
  }

  fillRoundRect(x: number, y: number, w: number, h: number, r: number, color: Color = WHITE): this {
    w = Math.round(w);
    h = Math.round(h);
    const [from, to] = this.visible(Math.round(y), h);
    for (let j = from; j < to; j++) {
      const n = inset(j, h, w, r);
      this.drawFastHLine(x + n, y + j, w - n * 2, color);
    }
    return this;
  }

  drawRoundRect(x: number, y: number, w: number, h: number, r: number, color: Color = WHITE): this {
    w = Math.round(w);
    h = Math.round(h);
    if (w <= 0) return this;
    const [from, to] = this.visible(Math.round(y), h);
    for (let j = from; j < to; j++) {
      const n = inset(j, h, w, r);
      // reaches as far in as the rows above and below, so that a corner has no holes
      const end = j === 0 || j === h - 1 ? w : Math.max(n + 1, inset(j - 1, h, w, r), inset(j + 1, h, w, r));
      this.edges(x + n, x + end, x + w - end, x + w - n, y + j, color);
    }
    return this;
  }

  /** The left run and the right run of an outline, or one run when they meet: no pixel is drawn twice. */
  private edges(a: number, b: number, c: number, d: number, y: number, color: Color): void {
    if (b >= c) this.drawFastHLine(a, y, d - a, color);
    else this.drawFastHLine(a, y, b - a, color).drawFastHLine(c, y, d - c, color);
  }

  fillEllipse(x: number, y: number, rx: number, ry: number, color: Color = WHITE): this {
    x = Math.round(x);
    y = Math.round(y);
    const n = Math.round(ry);
    const [from, to] = this.visible(y - n, n * 2 + 1);
    for (let j = from - n; j < to - n; j++) {
      const half = halfChord(j, rx, ry);
      this.drawFastHLine(x - half, y + j, half * 2 + 1, color);
    }
    return this;
  }

  drawEllipse(x: number, y: number, rx: number, ry: number, color: Color = WHITE): this {
    x = Math.round(x);
    y = Math.round(y);
    const n = Math.round(ry);
    const [from, to] = this.visible(y - n, n * 2 + 1);
    for (let j = from - n; j < to - n; j++) {
      const half = halfChord(j, rx, ry),
        next = Math.abs(j) < n ? halfChord(Math.abs(j) + 1, rx, ry) : -1,
        inner = Math.min(half, next + 1);
      this.edges(x - half, x - inner + 1, x + inner, x + half + 1, y + j, color);
    }
    return this;
  }

  fillCircle(x: number, y: number, r: number, color: Color = WHITE): this {
    return this.fillEllipse(x, y, r, r, color);
  }

  drawCircle(x: number, y: number, r: number, color: Color = WHITE): this {
    return this.drawEllipse(x, y, r, r, color);
  }

  drawTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, color: Color = WHITE): this {
    return this.drawPolygon([[x0, y0], [x1, y1], [x2, y2]], color); // prettier-ignore
  }

  fillTriangle(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, color: Color = WHITE): this {
    return this.fillPolygon([[x0, y0], [x1, y1], [x2, y2]], color); // prettier-ignore
  }

  /** One bit per pixel, rows padded to whole bytes, leftmost pixel in the highest bit, as Adafruit's. */
  drawBitmap(
    x: number,
    y: number,
    bitmap: ArrayLike<number>,
    w: number,
    h: number,
    color: Color = WHITE,
    background?: Color,
  ): this {
    return this.bits(x, y, bitmap, w, h, 7, color, background);
  }

  /** Like `drawBitmap`, for XBM files: the leftmost pixel is in the lowest bit. */
  drawXBitmap(
    x: number,
    y: number,
    bitmap: ArrayLike<number>,
    w: number,
    h: number,
    color: Color = WHITE,
    background?: Color,
  ): this {
    return this.bits(x, y, bitmap, w, h, 0, color, background);
  }

  /** `flip` is 7 when the leftmost pixel is in the highest bit, 0 when it is in the lowest. */
  private bits(
    x: number,
    y: number,
    bitmap: ArrayLike<number>,
    w: number,
    h: number,
    flip: number,
    color: Color,
    background?: Color,
  ): this {
    w = Math.round(w);
    h = Math.round(h);
    if (!Number.isSafeInteger(w)) return this;
    x = Math.round(x);
    y = Math.round(y);
    const stride = Math.ceil(w / 8),
      left = Math.max(0, this.clip.x0 - this.originX - x),
      right = Math.min(w, this.clip.x1 - this.originX - x),
      [from, to] = this.visible(y, h);
    if (right <= left) return this;
    for (let j = from; j < to; j++) {
      const lit = (i: number) => (bitmap[j * stride + Math.floor(i / 8)] >> ((i & 7) ^ flip)) & 1;
      // neighbours alike are drawn as one run
      for (let i = left, end; i < right; i = end) {
        const on = lit(i);
        for (end = i + 1; end < right && lit(end) === on;) end++;
        const paint = on ? color : background;
        if (paint !== undefined) this.drawFastHLine(x + i, y + j, end - i, paint);
      }
    }
    return this;
  }

  /** Copies a picture of plain light levels, one byte per pixel, row by row. */
  drawPixels(x: number, y: number, w: number, h: number, light: Uint8Array): this {
    w = Math.round(w);
    h = Math.round(h);
    x = Math.round(x) + this.originX;
    y = Math.round(y) + this.originY;
    const k = this.clip,
      x0 = Math.max(0, k.x0 - x),
      x1 = Math.min(w, k.x1 - x);
    if (x1 <= x0) return this;
    for (let j = Math.max(0, k.y0 - y), end = Math.min(h, k.y1 - y); j < end; j++)
      this.buffer.set(light.subarray(j * w + x0, j * w + x1), (y + j) * this.width + x + x0);
    return this;
  }

  /** Copies another surface, black included unless `key` leaves it out. */
  drawSurface(source: Surface, x: number, y: number, options: SurfaceOptions = {}): this {
    const scale = Math.max(1, Math.round(options.scale ?? 1)),
      { angle = 0, key, alpha = 255, blend = 'copy' } = options,
      part = partOf(source, options.from);
    if (angle || alpha < 255 || blend !== 'copy') return this.compose(source, x, y, scale, part, options);
    const { buffer: to, width, clip: k } = this,
      // a surface drawn on itself must be read as it was
      from = source === this ? source.buffer.slice() : source.buffer;
    x = Math.round(x) + this.originX;
    y = Math.round(y) + this.originY;
    // what the part has outside the source is not copied
    const x0 = Math.max(k.x0, x + Math.max(0, -part.x) * scale),
      x1 = Math.min(k.x1, x + Math.min(part.w, source.width - part.x) * scale),
      y0 = Math.max(k.y0, y + Math.max(0, -part.y) * scale),
      y1 = Math.min(k.y1, y + Math.min(part.h, source.height - part.y) * scale);
    if (x1 <= x0) return this;
    for (let j = y0; j < y1; j++) {
      const row = j * width,
        line = (Math.floor((j - y) / scale) + part.y) * source.width + part.x;
      if (key !== undefined)
        for (let i = x0; i < x1; i++) {
          const light = from[line + Math.floor((i - x) / scale)];
          if (light !== key) to[row + i] = light;
        }
      else if (scale === 1) to.set(from.subarray(line + x0 - x, line + x1 - x), row + x0);
      else if (j > y0 && (j - y) % scale) to.copyWithin(row + x0, row - width + x0, row - width + x1);
      else for (let i = x0; i < x1; i++) to[row + i] = from[line + Math.floor((i - x) / scale)];
    }
    return this;
  }

  /** A copy that is turned or mixed: each pixel it covers looks up where it comes from. */
  private compose(source: Surface, x: number, y: number, scale: number, part: Bounds, options: SurfaceOptions): this {
    const { angle = 0, key, alpha = 255, blend = 'copy' } = options;
    if (alpha <= 0) return this;
    const from = source === this ? source.buffer.slice() : source.buffer,
      mix = BLENDS[blend],
      { buffer: to, width, clip: k } = this,
      cos = Math.cos(angle),
      sin = Math.sin(angle),
      w = part.w * scale,
      h = part.h * scale,
      cx = Math.round(x) + this.originX + w / 2,
      cy = Math.round(y) + this.originY + h / 2,
      halfW = (Math.abs(cos) * w + Math.abs(sin) * h) / 2,
      halfH = (Math.abs(sin) * w + Math.abs(cos) * h) / 2;
    for (let j = Math.max(k.y0, Math.floor(cy - halfH)); j < Math.min(k.y1, Math.ceil(cy + halfH)); j++)
      for (let i = Math.max(k.x0, Math.floor(cx - halfW)); i < Math.min(k.x1, Math.ceil(cx + halfW)); i++) {
        const dx = i + 0.5 - cx,
          dy = j + 0.5 - cy;
        // the slack keeps quarter turns from falling on the wrong side of a pixel's edge
        let u = Math.floor((cos * dx + sin * dy + w / 2) / scale + 1e-7),
          v = Math.floor((cos * dy - sin * dx + h / 2) / scale + 1e-7);
        if (u < 0 || v < 0 || u >= part.w || v >= part.h) continue;
        u += part.x;
        v += part.y;
        if (u < 0 || v < 0 || u >= source.width || v >= source.height) continue;
        const s = v * source.width + u,
          light = from[s];
        if (light === key) continue;
        const p = j * width + i,
          under = to[p];
        to[p] = under + ((mix(under, light) - under) * Math.min(255, alpha)) / 255 + 0.5;
      }
    return this;
  }

  /** Takes a new picture of a 3D space and draws it. To draw the last one again, use `drawPixels` with its `light`. */
  drawSpace(space: Space, x = 0, y = 0): this {
    return this.drawPixels(x, y, space.width, space.height, space.render());
  }

  /**
   * Draws an image, a video frame or a canvas, dithered to fit the panel. Browser only, and a
   * picture from another origin needs CORS. The size defaults to that of the source.
   */
  drawImage(source: CanvasImageSource, x: number, y: number, options: ImageOptions = {}): this {
    const size = source as unknown as Record<string, number>;
    const sw = size.naturalWidth ?? size.videoWidth ?? size.displayWidth ?? size.width,
      sh = size.naturalHeight ?? size.videoHeight ?? size.displayHeight ?? size.height;
    const { width, height, ...style } = options;
    const w = Math.round(width ?? (height === undefined ? sw : Math.max(1, (height * sw) / sh))),
      h = Math.round(height ?? (width === undefined ? sh : Math.max(1, (width * sh) / sw)));
    const k = this.clip,
      left = Math.round(x) + this.originX,
      top = Math.round(y) + this.originY;
    // resizing a picture is slow: not for one that is out of sight
    if (left >= k.x1 || top >= k.y1 || left + w <= k.x0 || top + h <= k.y0) return this;
    const pixels = rasterize(source, sw, sh, w, h, {
      dither: 'floyd',
      levels: 16,
      contrast: 1,
      fit: 'contain',
      px: 0.5,
      py: 0.5,
      ...style,
    });
    return this.stamp(x, y, w, h, pixels);
  }

  /** Draws colours, one per pixel, row by row. */
  private stamp(x: number, y: number, w: number, h: number, colors: Uint16Array): this {
    if (!colors.length) return this;
    x = Math.round(x) + this.originX;
    y = Math.round(y) + this.originY;
    const { buffer: to, width, clip: k } = this,
      x0 = Math.max(0, k.x0 - x),
      x1 = Math.min(w, k.x1 - x);
    for (let j = Math.max(0, k.y0 - y), end = Math.min(h, k.y1 - y); j < end; j++)
      for (let i = x0; i < x1; i++) {
        const color = colors[j * w + i],
          a = color >> 8,
          light = color & 255,
          p = (y + j) * width + x + i;
        if (a >= 255) to[p] = light;
        else if (a > 0) to[p] += ((light - to[p]) * a) / 255 + 0.5;
      }
    return this;
  }

  /**
   * Where the next `print` starts. With the built-in font it is the top left: the line box is 12 pixels
   * tall, capitals start on its fourth row. With a font given to `setFont` it is on the baseline.
   */
  setCursor(x: number, y: number): this {
    this.cursorX = Math.round(x);
    this.cursorY = Math.round(y);
    return this;
  }

  getCursorX(): number {
    return this.cursorX;
  }

  getCursorY(): number {
    return this.cursorY;
  }

  setTextSize(size: number): this {
    this.textSize = textScale(size);
    return this;
  }

  getTextSize(): number {
    return this.textSize;
  }

  /** Without a background, what is behind the text stays. */
  setTextColor(color: Color, background: Color | null = null): this {
    this.textColor = color;
    this.textBackground = background;
    return this;
  }

  setTextStyle(style: TextStyle): this {
    this.textStyle = { ...style };
    return this;
  }

  /**
   * Writes with an Adafruit GFX font, or with the built-in one when called without. The cursor
   * moves to keep the baseline where it was. As in Adafruit GFX,
   * such a font has no text background and skips the characters it lacks; `bold` and `mono` do not apply.
   */
  setFont(font: GFXfont | null = null): this {
    // The GFX cursor sits on the last row of a capital, counting from row zero.
    if (!font !== !this.font) this.cursorY += (font ? 1 : -1) * (ASCENT - 1) * this.textSize;
    this.font = font;
    return this;
  }

  /** Whether `print` starts a new line at the right edge. */
  setTextWrap(wrap: boolean): this {
    this.textWrap = wrap;
    return this;
  }

  print(value: unknown): this {
    [this.cursorX, this.cursorY] = this.layout(String(value), this.cursorX, this.cursorY, (ch, x, y, advanced) =>
      this.put(ch, x, y, advanced, this.textColor, this.textSize),
    );
    return this;
  }

  private put(ch: string, x: number, y: number, advanced: number, color: Color, size: number): void {
    if (this.textBackground !== null && !this.font) this.fillRect(x, y, advanced, LINE * size, this.textBackground);
    this.drawChar(x, y, ch, color, size);
  }

  /** Draws a paragraph from `x, y`, broken between words. The cursor does not move. */
  drawText(value: unknown, x: number, y: number, options: TextOptions = {}): this {
    const { width = Infinity, color = this.textColor, align = 'left' } = options,
      size = textScale(options.size ?? this.textSize),
      { lineHeight = this.lineBox(size) } = options;
    x = Math.round(x);
    for (const line of this.lines(String(value), width, size)) {
      let start = x;
      if (this.font || align !== 'left') {
        const { left, w } = this.lineMetrics(line, size);
        start -= left + (align === 'right' ? w : align === 'center' ? w >> 1 : 0);
      }
      this.layout(line, start, Math.round(y), (ch, cx, cy, w) => this.put(ch, cx, cy, w, color, size), size, false);
      y += lineHeight;
    }
    return this;
  }

  /** The size `drawText` would take, without the space after the last letter of a line. */
  measureText(value: unknown, options: TextLayout = {}): { w: number; h: number } {
    const size = textScale(options.size ?? this.textSize),
      { width = Infinity, lineHeight = this.lineBox(size) } = options,
      lines = this.lines(String(value), width, size);
    return { w: Math.max(...lines.map((line) => this.lineMetrics(line, size).w)), h: lines.length * lineHeight };
  }

  private lineBox(size: number): number {
    return (this.font ? this.font.yAdvance : LINE) * size;
  }

  private lineMetrics(line: string, size: number): { left: number; w: number } {
    const { font } = this;
    if (font) {
      // Any glyph can extend past either end of the line. Keep the advance of spaces.
      let left = 0,
        right = 0;
      this.layout(
        line,
        0,
        0,
        (ch, x, _, advanced) => {
          const [, width, height, , xOffset] = gfxGlyph(font, ch)!;
          if (width && height && ch !== ' ') {
            left = Math.min(left, x + xOffset * size);
            right = Math.max(right, x + (xOffset + width) * size);
          } else right = Math.max(right, x + advanced);
        },
        size,
        false,
      );
      return { left, w: right - left };
    }
    let last = '',
      lastX = 0;
    this.layout(
      line,
      0,
      0,
      (ch, x) => {
        last = ch;
        lastX = x;
      },
      size,
      false,
    );
    if (!last) return { left: 0, w: 0 };
    const { bold = false, mono = false } = this.textStyle,
      // the whole cell even if the ink is narrower, or a counter would jump at every 1
      cell = (advanceOf(last, false, mono) - 1) * size + (bold ? boldBy(size) : 0);
    return { left: 0, w: lastX + Math.max(cell, this.glyphWidth(last, size)) };
  }

  /** From the cursor to the right edge, including any stroke that runs into the spacing. */
  private glyphWidth(ch: string, size: number): number {
    if (this.font) {
      const [, width, height, , xOffset] = gfxGlyph(this.font, ch)!;
      return width && height ? (xOffset + width) * size : 0;
    }
    const { bold = false, mono } = this.textStyle,
      m = mask(ch, size, bold);
    return (mono ? m.bx : 0) + m.w;
  }

  private lines(text: string, width: number, size: number): string[] {
    if (width === Infinity) return text.split('\n');
    const { bold, mono } = this.textStyle,
      { font } = this;
    if (font && !fontIds.has(font)) fontIds.set(font, ++fontCount);
    const face = font ? fontIds.get(font) : `${bold ? 'b' : ''}${mono ? 'm' : ''}`,
      key = `${size}/${width}/${face}/${text}`,
      hit = broken.get(key);
    if (hit) return hit;
    const lines: string[] = [];
    for (const paragraph of text.split('\n')) {
      let line: string | null = null;
      for (const word of paragraph.split(' ')) {
        const longer: string = line === null ? word : `${line} ${word}`;
        // a word that does not fit even on a line of its own stays on it, with its indentation
        if (!line?.trim() || this.lineMetrics(longer, size).w <= width) line = longer;
        else {
          lines.push(line);
          line = word;
        }
      }
      lines.push(line!);
    }
    if (broken.size > 400) broken.clear();
    broken.set(key, lines);
    return lines;
  }

  println(value: unknown = ''): this {
    return this.print(`${value}\n`);
  }

  /**
   * The box `print` would cover from `x, y`, which default to the cursor. With a font given to
   * `setFont` it is the box of the lit pixels, as in Adafruit GFX.
   */
  getTextBounds(value: unknown, x = this.cursorX, y = this.cursorY): Bounds {
    if (this.font) return this.inkBounds(this.font, String(value), x, y);
    let right = x,
      bottom = y;
    let left = x;
    this.layout(String(value), x, y, (_, cx, cy, advanced) => {
      left = Math.min(left, cx);
      right = Math.max(right, cx + advanced);
      bottom = Math.max(bottom, cy + LINE * this.textSize);
    });
    return { x: left, y, w: right - left, h: bottom - y };
  }

  private inkBounds(font: GFXfont, text: string, x: number, y: number): Bounds {
    const size = this.textSize;
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity;
    this.layout(text, x, y, (ch, cx, cy) => {
      const glyph = gfxGlyph(font, ch)!;
      cx = Math.round(cx) + glyph[4] * size;
      cy = Math.round(cy) + glyph[5] * size;
      gfxRuns(font, glyph, (column, row, length) => {
        left = Math.min(left, cx + column * size);
        top = Math.min(top, cy + row * size);
        right = Math.max(right, cx + (column + length) * size);
        bottom = Math.max(bottom, cy + (row + 1) * size);
      });
    });
    return right < left ? { x, y, w: 0, h: 0 } : { x: left, y: top, w: right - left, h: bottom - top };
  }

  /** Places every character, breaking lines; returns where the next one would go. */
  private layout(
    text: string,
    x: number,
    y: number,
    visit: (ch: string, x: number, y: number, advanced: number) => void,
    size = this.textSize,
    wrap = this.textWrap,
  ): [number, number] {
    const { bold = false, mono = false } = this.textStyle,
      { font } = this;
    // a letter and its accent may come apart, as in the names of files on macOS
    for (let ch of text.replace(/\P{M}\p{M}+/gu, (letter) => letter.normalize('NFC'))) {
      if (ch === '\r') continue;
      if (ch === '\n') {
        x = 0;
        y += this.lineBox(size);
        continue;
      }
      ch = font ? gfxDrawable(font, ch) : drawable(ch);
      if (!ch) continue;
      // only the ink has to fit: the space after it may hang over the edge
      const ink = wrap && x > 0 ? this.glyphWidth(ch, size) : 0;
      if (ink && x + ink > this.width - this.originX) {
        x = 0;
        y += this.lineBox(size);
      }
      const advanced = (font ? gfxGlyph(font, ch)![3] : advanceOf(ch, bold, mono)) * size;
      visit(ch, x, y, advanced);
      x += advanced;
    }
    return [x, y];
  }

  /** One character in the current text style; the cursor does not move. */
  drawChar(x: number, y: number, ch: string, color: Color = WHITE, size = 1): this {
    if (this.font) return this.drawGlyph(this.font, x, y, ch, color, textScale(size));
    const { bold = false, mono = false } = this.textStyle;
    ch = drawable(ch);
    if (!ch) return this;
    size = textScale(size);
    const m = mask(ch, size, bold);
    x = Math.round(x) + (mono ? m.bx : 0);
    y = Math.round(y);
    const k = this.clip,
      left = x + this.originX,
      top = y + this.originY;
    if (left >= k.x1 || top >= k.y1 || left + m.w <= k.x0 || top + m.h <= k.y0) return this;
    for (let i = 0; i < m.runs.length; i += 3)
      this.drawFastHLine(x + m.runs[i], y + m.runs[i + 1], m.runs[i + 2], color);
    return this;
  }

  private drawGlyph(font: GFXfont, x: number, y: number, ch: string, color: Color, size: number): this {
    const found = gfxGlyph(font, gfxDrawable(font, ch));
    if (!found) return this;
    const [, width, height, , xOffset, yOffset] = found;
    x = Math.round(x) + xOffset * size;
    y = Math.round(y) + yOffset * size;
    const k = this.clip,
      left = x + this.originX,
      top = y + this.originY;
    if (left >= k.x1 || top >= k.y1 || left + width * size <= k.x0 || top + height * size <= k.y0) return this;
    gfxRuns(font, found, (column, row, length) =>
      this.fillRect(x + column * size, y + row * size, length * size, size, color),
    );
    return this;
  }
}

/** The part of a surface to copy, in whole pixels: all of it by default. */
const partOf = ({ width, height }: Surface, { x, y, w, h }: Bounds = { x: 0, y: 0, w: width, h: height }): Bounds => ({
  x: Math.round(x),
  y: Math.round(y),
  w: Math.round(w),
  h: Math.round(h),
});

const textScale = (size: number): number => Math.max(1, Math.round(size));

/** Zeroed bytes whose storage is a whole number of 32-bit words, to compare them four at a time. */
export const lightBuffer = (n: number): Uint8Array<ArrayBuffer> => new Uint8Array(new ArrayBuffer((n + 3) & ~3), 0, n);

/**
 * Finds the first and last column of a line on row `y`, false where it has none: the pixels of Bresenham,
 * worked out row by row so that what is off the panel costs nothing. The ends are whole numbers.
 */
function run(x0: number, y0: number, x1: number, y1: number, y: number): boolean {
  const dx = Math.abs(x1 - x0),
    dy = Math.abs(y1 - y0),
    row = y0 < y1 ? y - y0 : y0 - y;
  if (row < 0 || row > dy) return false;
  let from: number, to: number;
  if (dy >= dx) {
    from = to = dy ? Math.floor((row * dx) / dy + 0.5) : 0;
  } else {
    from = dy ? Math.max(0, Math.ceil(((row - 0.5) * dx) / dy)) : 0;
    to = dy ? Math.min(dx, Math.ceil(((row + 0.5) * dx) / dy) - 1) : dx;
    if (to < from) return false;
  }
  runFrom = x0 < x1 ? x0 + from : x0 - to;
  runTo = x0 < x1 ? x0 + to : x0 - from;
  return true;
}

/** Where the sides of a closed shape cross row `y`, from left to right. */
function crossings(points: readonly Point[], y: number): number[] {
  const out: number[] = [];
  points.forEach(([x0, y0], i) => {
    const [x1, y1] = points[(i + 1) % points.length];
    // a corner belongs to one of its two sides only
    if (y0 <= y !== y1 <= y) out.push(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0));
  });
  return out.sort((a, b) => a - b);
}

/** Half the width, in pixels, of row `j` of an ellipse. The quarter pixel keeps small circles round. */
function halfChord(j: number, rx: number, ry: number): number {
  const k = j / (ry + 0.25);
  return Math.floor((rx + 0.25) * Math.sqrt(Math.max(0, 1 - k * k)));
}

/** Cells a rounded corner takes from each end of row `j`. */
function inset(j: number, h: number, w: number, r: number): number {
  r = Math.min(r, Math.floor(w / 2), Math.floor(h / 2));
  const d = Math.min(j, h - 1 - j);
  if (d >= r) return 0;
  const t = r - d - 0.5;
  return Math.round(r - Math.sqrt(Math.max(0, r * r - t * t)));
}
