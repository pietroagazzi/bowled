/**
 * 5×7 bitmap font, hand drawn for this library.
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
ßciikhhm æ00q5fkf Æfkkukkn ø00djlpm Ødjjlppm œ00alnkf Œfkknkkf ı00ggggg ȷ00c4444k8 łgggogg8 Ł88ao88f đ272fhhf
€78u8u87 £698s88v ¥ha4v4v4 ¢04fkkf4 §fge9e1u °ciic ·000g ¡g0ggggg ¿404gghe •00sss …000000l –000v —000v
‘8gg ’88g “5aa ”aak «005aka5 »00ka5ak ×00ha4ah ÷040v04 ±044v44v ©ehnlnhe ®ehvlnhe µ00hhhpmgg ¶fnnf555
ªe1fhf0v ºehhe0v ²o4gs ³o8o4o ¹8o8 ←048v84 ↑4el444 →042v24 ↓444le4 ↔00ahva ✓00124k8 ✗00ha4ah ●0evvve
○0ehhhe ■0vvvvv □0vhhhv ▲004eev ▼00vee4 ▶0gosog ◀013731 ★44veeah ♥0avvve4 ♦4evve4 ♪4655ks8
≤248420e ≥842480e ≠12v4v8g ≈8l208l2 ∞000alla √3222ia4 Ωehhhaar π00vaaaa █vvvvvvvvv ▀vvvv ▄00000vvvv ░l0l0l0l0l
`;

export interface Glyph {
  /** Width in cells, side bearing excluded. */
  w: number;
  /** 12 rows (10 above the baseline, 2 below); bit 4 is the leftmost column. */
  rows: Uint8Array;
  /** Hand-tuned 1× bold rows (6 bits wide, bit 5 leftmost), when algorithmic embolden misplaces pixels. */
  bold?: Uint8Array;
}

export const ASCENT = 10;
export const DESCENT = 2;
export const LINE = ASCENT + DESCENT;
/** Cells per em: `font-size: 8 * pitch` renders one font cell per OLED pixel. */
export const EM = 8;
const CAP_ROW = 3;

const table = new Map<string, string>([[' ', '']]);
for (const token of SOURCE.split(/\s+/)) if (token) table.set(token[0], token.slice(1));

/** Two-row accents keyed by combining mark: [row, row], drawn in columns 1-3. */
const ACCENTS: Record<number, [number, number]> = {
  0x300: [8, 4],
  0x301: [2, 4],
  0x302: [4, 10],
  0x303: [13, 22],
  0x304: [0, 14],
  0x306: [10, 4],
  0x307: [0, 4],
  0x308: [0, 10],
  0x30a: [4, 4],
  0x30b: [9, 18],
  0x30c: [10, 4],
};

function parse(src: string, keepWidth: boolean): Glyph {
  const rows = new Uint8Array(LINE);
  for (let i = 0; i < src.length && CAP_ROW + i < LINE; i++) rows[CAP_ROW + i] = parseInt(src[i], 32);
  return keepWidth ? { w: 5, rows } : trim(rows);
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

function compose(ch: string): Glyph | null {
  const nfd = ch.normalize('NFD');
  if (nfd.length !== 2) return null;
  const mark = nfd.charCodeAt(1);
  const src = table.get(nfd[0] === 'i' ? 'ı' : nfd[0] === 'j' ? 'ȷ' : nfd[0]);
  if (src === undefined) return null;
  const base = parse(src, false);
  const rows = base.rows.slice();
  if (mark === 0x327 || mark === 0x328) {
    const cedilla = mark === 0x327;
    rows[ASCENT] |= cedilla ? 4 : 2;
    rows[ASCENT + 1] |= cedilla ? 8 : 3;
    return { w: cedilla ? Math.max(base.w, 3) : 5, rows };
  }
  const accent = ACCENTS[mark];
  if (!accent) return null;
  let top = 0;
  while (top < LINE && !rows[top]) top++;
  // Accents are centred on column 2: centre the letter there too, then trim.
  const pad = (5 - base.w) >> 1;
  if (pad) for (let i = 0; i < LINE; i++) rows[i] >>= pad;
  rows[top - 3] |= accent[0];
  rows[top - 2] |= accent[1];
  return trim(rows);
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
  if (ch === ' ' || ch === '\t') g = glyph(' ');
  else {
    const src = table.get(ch);
    // digits keep a fixed width so that counters do not jump
    g = src !== undefined ? parse(src, ch >= '0' && ch <= '9') : compose(ch);
    const b = BOLD_1X[ch];
    if (g && b) {
      g.bold = new Uint8Array(LINE);
      g.bold.set(b, CAP_ROW);
    }
  }
  cache.set(ch, g);
  return g;
}

let covered: string[] | null = null;

/** Every character the font covers, sorted by code point. */
export function coverage(): string[] {
  if (!covered) {
    const out = new Set<string>(table.keys());
    for (let c = 0xa0; c < 0x180; c++) {
      const ch = String.fromCharCode(c);
      if (glyph(ch)) out.add(ch);
    }
    covered = [...out].sort((a, b) => a.charCodeAt(0) - b.charCodeAt(0));
  }
  return covered.slice();
}

/** Horizontal advance in cells. */
export function advance(g: Glyph, bold: boolean, mono: boolean): number {
  return (mono ? 5 : g.w) + (bold ? 2 : 1);
}

/** Bold row, 6 bits wide: smears one pixel to the right, but never closes a one-pixel counter. */
export function embolden(row: number): number {
  return (row << 1) | (row & ~(row << 2));
}

/** Row `y` of a glyph, 6 bits wide, as both the canvas masks and the generated font draw it. */
export function glyphRow(g: Glyph, y: number, bold: boolean): number {
  return bold ? (g.bold ? g.bold[y] : embolden(g.rows[y])) : g.rows[y] << 1;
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
const boldBy = (scale: number): number => Math.max(1, Math.round(scale * 0.25));

/** Columns an italic glyph is pushed right at row `y`: one cell at the capitals, nothing at the baseline. */
const lean = (scale: number, y: number): number => Math.min(scale, Math.max(0, Math.round((ASCENT * scale - y) / 7)));

/**
 * Bold and italic of a bitmap, by rule. Bold copies every stroke to its right, except where
 * that would close a one-pixel gap; italic shears the glyph to the right, one scaled cell over
 * the height of the capitals. `limit` is the widest a glyph may be (its advance box).
 */
export function derive(base: Drawn, scale: number, bold: boolean, italic: boolean, limit: number): Drawn {
  const h = LINE * scale,
    b = bold ? boldBy(scale) : 0,
    lean1 = italic ? scale : 0;
  const w = Math.min(base.w + b + lean1, limit),
    data = new Uint8Array(w * h);
  const lit = (y: number, x: number) => x >= 0 && x < base.w && base.data[y * base.w + x] > 0;
  for (let y = 0; y < h; y++) {
    const dx = italic ? lean(scale, y) : 0;
    for (let x = 0; x < base.w; x++) {
      if (!lit(y, x)) continue;
      for (let d = 0; d <= b; d++) {
        const p = x + d,
          to = p + dx;
        // a smear that lands next to another stroke would close the gap between them
        if (d && lit(y, p + 1)) break;
        if (to < w) data[y * w + to] = 255;
      }
    }
  }
  return { w, data };
}
