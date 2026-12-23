/** Pictures of a surface as the bytes of real displays. */
import { BAYER } from '../color.ts';
import type { Bounds, Surface } from '../surface.ts';

export interface PackOptions {
  /** Light from which a pixel is on. */
  threshold?: number;
  /** Greys become a pattern of on and off pixels, and `threshold` is not used. */
  dither?: boolean;
  /** The part of the surface to take. */
  region?: Bounds;
}

/** Whether each pixel of the region is on, on a display of one bit. */
function bits(surface: Surface, { threshold = 128, dither = false, region }: PackOptions) {
  const w = Math.round(region?.w ?? surface.width),
    h = Math.round(region?.h ?? surface.height),
    // the whole surface is the whole buffer, wherever its origin is
    light = region ? surface.getPixels(region.x, region.y, w, h) : surface.buffer;
  return {
    w,
    h,
    on: (i: number, j: number) =>
      light[j * w + i] >= (dither ? ((BAYER[((j & 7) << 3) | (i & 7)] + 0.5) * 255) / 64 : threshold),
  };
}

function rows(surface: Surface, options: PackOptions, bit: (i: number) => number): Uint8Array {
  const { w, h, on } = bits(surface, options),
    stride = (w + 7) >> 3,
    out = new Uint8Array(stride * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (on(i, j)) out[j * stride + (i >> 3)] |= bit(i);
  return out;
}

/** What Adafruit's `drawBitmap` takes, and this library's. */
export const toBitmap = (surface: Surface, options: PackOptions = {}): Uint8Array =>
  rows(surface, options, (i) => 128 >> (i & 7));

/** What `drawXBitmap` takes, as in XBM files. */
export const toXBM = (surface: Surface, options: PackOptions = {}): Uint8Array =>
  rows(surface, options, (i) => 1 << (i & 7));

/** The memory of an SSD1306: pages of 8 rows, a byte for each column, the top row in the lowest bit. */
export function toSSD1306(surface: Surface, options: PackOptions = {}): Uint8Array {
  const { w, h, on } = bits(surface, options),
    out = new Uint8Array(w * Math.ceil(h / 8));
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (on(i, j)) out[(j >> 3) * w + i] |= 1 << (j & 7);
  return out;
}

/** Bytes as an array to paste into a sketch. */
export function toCArray(bytes: ArrayLike<number>, name = 'bitmap'): string {
  const hex = Array.from(bytes, (byte) => `0x${byte.toString(16).padStart(2, '0')}`),
    lines: string[] = [];
  for (let i = 0; i < hex.length; i += 12) lines.push(`  ${hex.slice(i, i + 12).join(', ')},`);
  return `const uint8_t ${name}[] PROGMEM = {\n${lines.join('\n')}\n};\n`;
}
