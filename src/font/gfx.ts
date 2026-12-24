/** Fonts in the format of Adafruit GFX, as the `.h` files of its `Fonts` folder. */

/** The fields of `GFXglyph`, in the order of the C struct. */
export type GFXglyph = readonly [
  bitmapOffset: number,
  width: number,
  height: number,
  xAdvance: number,
  /** From the cursor to the left edge of the bitmap. */
  xOffset: number,
  /** From the baseline to the top edge of the bitmap, negative above it. */
  yOffset: number,
];

export interface GFXfont {
  /** One bit per pixel, leftmost in the highest. Rows are not padded; each glyph starts on a byte. */
  bitmap: ArrayLike<number>;
  /** One for each code point from `first` to `last`. */
  glyph: readonly GFXglyph[];
  first: number;
  last: number;
  /** Rows from one baseline to the next. */
  yAdvance: number;
}

export const gfxGlyph = (font: GFXfont, ch: string): GFXglyph | undefined => {
  const code = ch.codePointAt(0)!;
  return code >= font.first && code <= font.last ? font.glyph[code - font.first] : undefined;
};

/** What is drawn for a character: like Adafruit, nothing if the font lacks it. */
export function gfxDrawable(font: GFXfont, ch: string): string {
  if (gfxGlyph(font, ch)) return ch;
  return /^\p{Zs}$/u.test(ch) && gfxGlyph(font, ' ') ? ' ' : '';
}

/** Calls `visit` for each horizontal run of lit pixels in a glyph. */
export function gfxRuns(
  { bitmap }: GFXfont,
  [offset, width, height]: GFXglyph,
  visit: (column: number, row: number, length: number) => void,
): void {
  const lit = (bit: number) => bitmap[offset + (bit >> 3)] & (128 >> (bit & 7));
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      if (!lit(row * width + column)) continue;
      const from = column;
      while (column + 1 < width && lit(row * width + column + 1)) column++;
      visit(from, row, column - from + 1);
    }
}
