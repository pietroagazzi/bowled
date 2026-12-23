/**
 * 5×7 bitmap font, hand drawn for this library. It covers printable ASCII.
 *
 * Each token is a character followed by one base-32 digit per row, top to bottom:
 * the five bits of the digit are the five columns (16 = leftmost). Rows 0-6 sit
 * between cap height and baseline, rows 7-8 are descenders; missing rows are empty.
 * e.g. `Aehhvhhh` = 01110 10001 10001 11111 10001 10001 10001
 */
const SOURCE = `
!ggggg0g "kkk #aavavaa $4fke5u4 %op248j3 &cik8lid 'ggg (48ggg84 )g84448g *04lel4 +044v44 ,0000088g -000u
.000000g /01248g 0ehjlphe 14c4444e 2eh1248v 3v2421he 426aiv22 5vgu11he 668guhhe 7v124888 8ehhehhe 9ehhf12c
:00g000g ;0080088g <248g842 =00v0v >g84248g ?eh12404 @ehnlngf
Aehhvhhh Buhhuhhu Cehggghe Duhhhhhu Evgguggv Fvgguggg Gehgnhhe Hhhhvhhh Is88888s J72222ic Khikokih Lggggggv
Mhrllhhh Nhhpljhh Oehhhhhe Puhhuggg Qehhhlid Ruhhukih Sfgge11u Tv444444 Uhhhhhhe Vhhhhha4 Whhhllla Xhha4ahh
Yhhha444 Zv1248gv [sgggggs \\0g8421 ]s44444s ^4ah _0000000v \`g8
a00e1fhf bggmphhu c00egghe d11djhhf e00ehvge f698s888 g00fhhhf1e hggmphhh ig0ggggg j40c4444k8 kggikoki
lgggggg8 m00qllll n00mphhh o00ehhhe p00uhhhugg q00fhhhf11 r00mpggg s00fge1u t88s8896 u00hhhjd v00hhha4
w00hhlla x00ha4ah y00hhhhf1e z00v248v {688g886 |ggggggggg }o44244o ~008l2
`;

export interface Glyph {
  /** Width in cells, side bearing excluded. */
  w: number;
  /** 12 rows (10 above the baseline, 2 below); bit 4 is the leftmost column. */
  rows: Uint8Array;
  /** Hand-tuned 1× bold rows (6 bits wide, bit 5 leftmost), when algorithmic embolden misplaces pixels. */
  bold?: Uint8Array;
  /** Strokes on the last column run on through the letter spacing, so that lines and bars join up. */
  join?: boolean;
}

export const ASCENT = 10;
export const DESCENT = 2;
export const LINE = ASCENT + DESCENT;
const CAP_ROW = 3;

const table = new Map<string, string>([[' ', '']]);
for (const token of SOURCE.split(/\s+/)) if (token) table.set(token[0], token.slice(1));

/** Drawn in place of any character the font lacks. */
export const MISSING = '□';
const MISSING_ROWS = '0vhhhv';

/** Glyphs added at runtime, rows from the top of the line. They win over the built-in ones. */
const extra = new Map<string, { rows: string }[]>();
const listeners = new Set<() => void>();

function parse(src: string, keepWidth: boolean, from = CAP_ROW): Glyph {
  const rows = new Uint8Array(LINE);
  for (let i = 0; i < src.length && from + i < LINE; i++) rows[from + i] = parseInt(src[i], 32);
  return keepWidth ? { w: 5, rows } : trim(rows);
}

/**
 * Digits keep a fixed width so that counters do not jump; box drawing, blocks and braille
 * keep theirs so that they line up in columns.
 */
const fixed = (ch: string): boolean => (ch >= '0' && ch <= '9') || /[\u2500-\u259f\u2800-\u28ff]/.test(ch);

function source(ch: string): Glyph | null {
  const own = extra.get(ch)?.at(-1)?.rows;
  if (own !== undefined) return parse(own, fixed(ch), 0);
  const src = ch === MISSING ? MISSING_ROWS : table.get(ch);
  return src === undefined ? null : parse(src, fixed(ch));
}

/**
 * Adds or replaces the glyph of one character. `rows` holds up to 12 base-32 digits, one
 * per row from the top of the line (rows 3-9 are the capitals, 10-11 the descenders); the
 * five bits of a digit are the five columns, 16 the leftmost. Returns the undo.
 */
export function registerGlyph(ch: string, rows: string): () => void {
  const code = ch.codePointAt(0) ?? 0x10000;
  if (ch.length !== 1 || code > 0xffff || !/^[\da-v]{0,12}$/i.test(rows))
    throw new TypeError(`bowled: invalid glyph for "${ch}"`);
  const layers = extra.get(ch) ?? [],
    layer = { rows };
  layers.push(layer);
  extra.set(ch, layers);
  changed();
  return () => {
    const i = layers.indexOf(layer);
    if (i < 0) return;
    layers.splice(i, 1);
    if (!layers.length) extra.delete(ch);
    if (i === layers.length) changed();
  };
}

/** Calls back whenever the set of glyphs changes. */
export function onGlyphChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function changed(): void {
  cache.clear();
  for (const l of listeners) l();
}

function trim(rows: Uint8Array): Glyph {
  let all = 0;
  for (const r of rows) all |= r;
  if (!all) return { w: 3, rows };
  let left = 0;
  while (!(all & (16 >> left))) left++;
  let right = 4;
  while (!(all & (16 >> right))) right--;
  if (left) for (let i = 0; i < LINE; i++) rows[i] <<= left;
  return { w: right - left + 1, rows };
}

/** Hand-tuned 1× bold bitmaps (6 bits wide, rows 3–9) for glyphs where smearing misplaces pixels. */
const BOLD_1X: Record<string, readonly number[]> = {
  G: [0b011110, 0b110011, 0b110000, 0b110111, 0b110011, 0b110011, 0b011110],
  h: [0b110000, 0b110000, 0b111110, 0b110011, 0b110011, 0b110011, 0b110011],
  K: [0b110011, 0b110110, 0b111100, 0b111000, 0b111100, 0b110110, 0b110011],
  k: [0b110000, 0b110000, 0b110110, 0b111100, 0b111000, 0b111100, 0b110110],
  M: [0b110011, 0b111111, 0b101101, 0b101101, 0b110011, 0b110011, 0b110011],
  N: [0b110011, 0b111011, 0b111101, 0b101111, 0b110111, 0b110011, 0b110011],
  R: [0b111110, 0b110011, 0b110011, 0b111110, 0b111100, 0b110110, 0b110011],
  W: [0b110011, 0b110011, 0b110011, 0b101101, 0b101101, 0b111111, 0b110011],
  w: [0b000000, 0b000000, 0b110011, 0b110011, 0b101101, 0b111111, 0b110011],
};

const cache = new Map<string, Glyph | null>();

/** Bitmap for a character, or null when the built-in font does not cover it. */
export function glyph(ch: string): Glyph | null {
  let g = cache.get(ch);
  if (g !== undefined) return g;
  if (ch === '\u00a0' || ch === '\t') g = glyph(' ');
  else {
    g = source(ch);
    if (g && /[\u2500-\u259f]/.test(ch)) g.join = true;
    // the hand-tuned bold belongs to the built-in drawing, not to one registered in its place
    const b = extra.has(ch) ? undefined : BOLD_1X[ch];
    if (g && b) {
      g.bold = new Uint8Array(LINE);
      g.bold.set(b, CAP_ROW);
    }
  }
  cache.set(ch, g);
  return g;
}

/** Every character the font covers, sorted by code point: printable ASCII and the glyphs added at runtime. */
export function coverage(): string[] {
  return [...new Set([...table.keys(), ...extra.keys()])].sort((a, b) => a.charCodeAt(0) - b.charCodeAt(0));
}

/** Horizontal advance in cells. */
export function advance(g: Glyph, bold: boolean, mono: boolean): number {
  return (mono ? 5 : g.w) + (bold ? 2 : 1);
}

/** Left offset of the bitmap inside its advance box (monospace centring). */
export function bearing(g: Glyph, mono: boolean): number {
  return mono ? (5 - g.w) >> 1 : 0;
}

/** Light as 0/255 coverage, `w` columns by `LINE × scale` rows. */
export interface Drawn {
  w: number;
  data: Uint8Array;
}

/** Pixels that go right of a stroke when a glyph is emboldened. */
export const boldBy = (scale: number): number => Math.max(1, Math.round(scale * 0.25));

/**
 * Bold of a bitmap, by rule: every stroke is copied to its right, except where that would close a
 * one-pixel gap. `limit` is the widest a glyph may be (its advance box).
 */
export function embolden(base: Drawn, scale: number, limit: number): Drawn {
  const h = LINE * scale,
    b = boldBy(scale),
    w = Math.min(base.w + b, limit),
    data = new Uint8Array(w * h);
  const lit = (y: number, x: number) => x >= 0 && x < base.w && base.data[y * base.w + x] > 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < base.w; x++) {
      if (!lit(y, x)) continue;
      for (let d = 0; d <= b; d++) {
        const to = x + d;
        // a smear that lands next to another stroke would close the gap between them
        if (d && lit(y, to + 1)) break;
        if (to < w) data[y * w + to] = 255;
      }
    }
  return { w, data };
}
