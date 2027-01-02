/**
 * A font with the widths of the built-in one and nothing to see. Given to a native text field, it makes
 * the browser place the caret, the selection and its handles where the characters are drawn.
 */
import { advanceOf, drawable } from '../font/face.ts';
import { ASCENT, DESCENT, coverage, onGlyphChange } from '../font/glyphs.ts';

/** OLED pixels to an em, the least a font can have. It keeps text at 16 CSS pixels or more, below which iOS zooms in. */
export const EM = 16;
export const FAMILY = 'bowled-ui';

const advance = (ch: string): number => {
  const shown = drawable(ch);
  return shown ? advanceOf(shown, false, false) : 0;
};

const u16 = (...values: number[]) => values.flatMap((v) => [(v >> 8) & 255, v & 255]);
const u32 = (...values: number[]) => values.flatMap((v) => u16(v >>> 16, v));
const zeros = (n: number) => new Array<number>(n).fill(0);
const sum = (bytes: ArrayLike<number>) => {
  let total = 0;
  for (let i = 0; i < bytes.length; i++) total = (total + bytes[i] * 2 ** (24 - 8 * (i & 3))) % 2 ** 32;
  return total;
};

/** A TrueType file with an empty glyph for each code point, as wide as `widths` says in units of 1/16 em. */
export function blankFont(widths: ReadonlyMap<number, number>): Uint8Array<ArrayBuffer> {
  const codes = [...widths.keys()].sort((a, b) => a - b),
    advances = [0, ...codes.map((code) => widths.get(code)!)],
    count = advances.length,
    widest = Math.max(...advances),
    last = Math.min(codes.at(-1) ?? 0, 0xffff),
    family = [...FAMILY].flatMap((ch) => u16(ch.charCodeAt(0))),
    // family, style, full name and PostScript name
    names = [1, 2, 4, 6];
  const tables: Record<string, number[]> = {
    'OS/2': [
      ...u16(4, widest, 400, 5, 0),
      ...zeros(20 + 2 + 10 + 16 + 4),
      // regular, with the typographic metrics
      ...u16(0xc0, Math.min(codes[0] ?? 0, 0xffff), last, ASCENT, -DESCENT, 0, ASCENT, DESCENT),
      ...zeros(8),
      ...u16(0, 0, 0, 32, 1),
    ],
    cmap: [
      ...u16(0, 1, 3, 10),
      ...u32(12),
      ...u16(12, 0),
      ...u32(16 + codes.length * 12, 0, codes.length),
      ...codes.flatMap((code, i) => u32(code, code, i + 1)),
    ],
    glyf: zeros(4),
    head: [
      ...u32(0x10000, 0x10000, 0, 0x5f0f3cf5),
      ...u16(3, EM),
      ...zeros(16),
      ...u16(0, -DESCENT, widest, ASCENT, 0, 8, 2, 0, 0),
    ],
    hhea: [...u32(0x10000), ...u16(ASCENT, -DESCENT, 0, widest, 0, 0, 0, 1), ...zeros(14), ...u16(count)],
    hmtx: advances.flatMap((w) => u16(w, 0)),
    loca: zeros((count + 1) * 2),
    maxp: [...u32(0x10000), ...u16(count), ...zeros(8), ...u16(2), ...zeros(16)],
    name: [
      ...u16(0, names.length, 6 + names.length * 12),
      ...names.flatMap((id) => u16(3, 1, 0x409, id, family.length, 0)),
      ...family,
    ],
    post: [...u32(0x30000), ...zeros(28)],
  };

  const tags = Object.keys(tables),
    power = Math.floor(Math.log2(tags.length)),
    directory = [...u32(0x10000), ...u16(tags.length, 16 << power, power, (tags.length - (1 << power)) * 16)],
    body: number[] = [],
    start = 12 + tags.length * 16;
  let head = 0;
  for (const tag of tags) {
    const data = tables[tag];
    if (tag === 'head') head = start + body.length;
    directory.push(...[...tag].map((ch) => ch.charCodeAt(0)), ...u32(sum(data), start + body.length, data.length));
    body.push(...data, ...zeros(-data.length & 3));
  }
  const file = Uint8Array.from([...directory, ...body]);
  new DataView(file.buffer).setUint32(head + 8, 0xb1b0afba - sum(file));
  return file;
}

/** As `Surface` draws it: a letter and its accent may come apart. */
const composed = (text: string) => text.replace(/\P{M}\p{M}+/gu, (letter) => letter.normalize('NFC'));

/** Characters the built-in font lacks that were typed so far: they are drawn as boxes, and as wide. */
const lacking = new Set<string>();
let known: Set<string> | undefined, face: FontFace | undefined;
onGlyphChange(() => (known = undefined));

/** Makes sure the browser has the width of every character of `text`. */
export function prepare(text = ''): void {
  let stale = !known;
  known ??= new Set([...coverage(), '\u00a0', ...lacking]);
  // the browser composes only what the font has
  for (const ch of text + composed(text))
    if (!known.has(ch)) {
      known.add(ch);
      lacking.add(ch);
      stale = true;
    }
  if (!stale) return;
  const next = new FontFace(FAMILY, blankFont(new Map([...known].map((ch) => [ch.codePointAt(0)!, advance(ch)]))));
  document.fonts.add(next);
  if (face) document.fonts.delete(face);
  face = next;
}

/** Columns that `text` takes. */
export function widthOf(text: string): number {
  let w = 0;
  for (const ch of composed(text)) w += advance(ch);
  return w;
}
