import { LINE, MISSING, advance, bearing, embolden, glyph, onGlyphChange, type Drawn, type Glyph } from './glyphs.ts';

/** A scaled glyph as horizontal runs, three numbers each: column, row and length. */
export interface Mask {
  w: number;
  h: number;
  /** Columns more when every character is as wide as the widest. */
  bx: number;
  runs: number[];
}

const unseen = /^\p{Default_Ignorable_Code_Point}*$/u;

function toMask({ w, data }: Drawn, bx: number): Mask {
  const runs: number[] = [],
    h = w ? data.length / w : 0;
  let right = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!data[y * w + x]) continue;
      const from = x;
      while (x < w && data[y * w + x]) x++;
      right = Math.max(right, x);
      runs.push(from, y, x - from);
    }
  // A digit need not reach the right edge of its fixed width. Keep the width of spaces.
  return { w: right || w, h, bx, runs };
}

/** Each pixel as a solid block of `scale × scale`. */
function enlarge(lit: (x: number, y: number) => boolean, cols: number, rows: number, scale: number): Drawn {
  const w = cols * scale,
    data = new Uint8Array(w * rows * scale);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++)
      if (lit(x, y))
        for (let dy = 0; dy < scale; dy++)
          data.fill(255, (y * scale + dy) * w + x * scale, (y * scale + dy) * w + (x + 1) * scale);
  return { w, data };
}

/** The 5×7 bitmap, with bold derived from it by rule. */
function makeMask(g: Glyph, scale: number, bold: boolean): Mask {
  if (scale === 1 && bold && g.bold) {
    const w = g.w + 1,
      data = new Uint8Array(w * LINE);
    for (let y = 0; y < LINE; y++) {
      const row = g.bold[y];
      for (let x = 0; x < w; x++) if (row & (32 >> x)) data[y * w + x] = 255;
    }
    return toMask({ w, data }, bearing(g, true));
  }
  // a joining glyph draws its last column again in the spacing after it
  const base = enlarge((x, y) => (g.rows[y] & (x < g.w ? 16 >> x : 1)) > 0, g.join ? g.w + 1 : g.w, LINE, scale);
  const d = bold ? embolden(base, scale, advance(g, true, false) * scale) : base;
  return toMask(d, bearing(g, true) * scale);
}

const masks = new Map<string, Mask>();
onGlyphChange(() => masks.clear());

/** The mask of a `drawable` character, worked out once however many times it is drawn. */
export function mask(ch: string, scale: number, bold: boolean): Mask {
  const key = ch + scale + (bold ? 'b' : '');
  let hit = masks.get(key);
  if (!hit) {
    hit = makeMask(glyph(ch)!, scale, bold);
    if (masks.size > 4000) masks.clear();
    masks.set(key, hit);
  }
  return hit;
}

/** What is drawn for a character: a box if the font lacks it, an empty string if it is not meant to be seen. */
export function drawable(ch: string): string {
  if (glyph(ch)) return ch;
  if (/^\p{Zs}$/u.test(ch)) return ' ';
  return unseen.test(ch) ? '' : MISSING;
}

/** Columns from a `drawable` character to the next, at size 1. */
export const advanceOf = (ch: string, bold: boolean, mono: boolean): number => advance(glyph(ch)!, bold, mono);
