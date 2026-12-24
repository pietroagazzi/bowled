/** Pictures of a surface as the bytes of real displays, and the fonts written for them. */
import { BAYER } from '../color.ts';
import type { GFXfont, GFXglyph } from '../font/gfx.ts';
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

/**
 * The lines a C compiler would keep, with the macros they define. Only what font files use: a
 * condition is one name or number.
 */
function preprocess(source: string): { code: string; macros: Map<string, string> } {
  const macros = new Map<string, string>(),
    // for each open condition, whether its current branch is the one kept
    open: boolean[] = [],
    lines: string[] = [];
  for (const line of source.split('\n')) {
    const [, directive, rest = ''] = /^\s*#\s*(\w+)\s*(.*?)\s*$/.exec(line) ?? [],
      kept = open.every(Boolean);
    if (directive === 'ifdef') open.push(macros.has(rest));
    else if (directive === 'ifndef') open.push(!macros.has(rest));
    else if (directive === 'if') {
      const name = rest.replace(/[()\s]/g, '');
      open.push(Number(macros.get(name) ?? name) > 0);
    } else if (directive === 'else') open.push(!open.pop());
    else if (directive === 'endif') open.pop();
    else if (directive === 'define' && kept) {
      const [name, ...value] = rest.split(/\s+/);
      macros.set(name, value.join(' '));
    } else if (!directive && kept) lines.push(line);
  }
  return { code: lines.join('\n'), macros };
}

/**
 * Reads the source of an Adafruit GFX font, as the `.h` files of its `Fonts` folder and those made
 * by `fontconvert`, for `setFont`. One font per source.
 */
export function parseGFXFont(source: string): GFXfont {
  const { code, macros } = preprocess(source.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ''));
  /** What is between the braces of the declaration of a `type`. */
  const body = (type: string): string => {
    const found = new RegExp(`\\b${type}\\b[^;={]*=\\s*\\{([\\s\\S]*?)\\}\\s*;`).exec(code);
    if (!found) throw new SyntaxError(`Bowled: no ${type} declaration in the font source`);
    return found[1];
  };
  const numbers = (text: string) => (text.match(/-?\b(0x[\da-f]+|\d+)\b/gi) ?? []).map(Number);
  const bitmap = Uint8Array.from(numbers(body('uint8_t'))),
    // the two pointers come first: their names may hold digits, but no number of their own
    [first, last, yAdvance] = numbers(body('GFXfont').replace(/\w+/g, (word) => macros.get(word) ?? word)),
    count = last - first + 1,
    // Extended TomThumb includes extra glyphs beyond the last addressable character.
    glyph = Array.from(body('GFXglyph').matchAll(/\{([^{}]*)\}/g), ([, fields]) => numbers(fields)).slice(0, count);
  if (yAdvance === undefined || count <= 0 || glyph.length !== count || glyph.some((g) => g.length !== 6))
    throw new SyntaxError('Bowled: the glyphs do not match the GFXfont declaration');
  return { bitmap, glyph: glyph as unknown as GFXglyph[], first, last, yAdvance };
}
