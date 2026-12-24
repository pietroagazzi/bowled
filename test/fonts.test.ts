import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GFXfont } from '../src/font/gfx.ts';
import { parseGFXFont } from '../src/formats/index.ts';
import { Surface } from '../src/surface.ts';
import { BLACK, WHITE } from '../src/color.ts';

// space, a ring of 3×3 on the baseline and a descender of 1×3
const font: GFXfont = {
  bitmap: [0b11110111, 0b10000000, 0b11100000],
  glyph: [
    [0, 0, 0, 2, 0, 0],
    [0, 3, 3, 4, 0, -3],
    [2, 1, 3, 3, 1, -1],
  ],
  first: 0x20,
  last: 0x22,
  yAdvance: 6,
};
const RING = '!';
const TAIL = '"';

const rows = (s: Surface) =>
  Array.from({ length: s.height }, (_, y) =>
    Array.from({ length: s.width }, (_, x) => (s.getPixel(x, y) > 127 ? '#' : '.')).join(''),
  );

test('GFX fonts: the cursor is on the baseline and offsets are applied', () => {
  const s = new Surface(8, 6).setFont(font).setCursor(0, 3).print(`${RING}${TAIL}`);
  assert.deepEqual(rows(s), ['###.....', '#.#.....', '###..#..', '.....#..', '.....#..', '........']);
  assert.deepEqual([s.getCursorX(), s.getCursorY()], [7, 3]);
});

test('GFX fonts: text size enlarges glyphs, offsets and advances', () => {
  const s = new Surface(8, 6).setTextSize(2).setFont(font).setCursor(0, 6).print(RING);
  assert.deepEqual(rows(s), ['######..', '######..', '##..##..', '##..##..', '######..', '######..']);
  assert.equal(s.getCursorX(), 8);
});

test('GFX fonts: newlines and wrapping advance by yAdvance, when the ink would cross the edge', () => {
  const s = new Surface(7, 30).setFont(font).setCursor(0, 3).print(`${RING}${RING}\n`);
  assert.deepEqual([s.getCursorX(), s.getCursorY()], [0, 9]);
  s.print(`${RING}${RING}${RING}`);
  assert.equal(s.getCursorY(), 15);
});

test('GFX fonts: missing characters are skipped and there is no background', () => {
  const s = new Surface(8, 4).fillScreen().setTextColor(BLACK, WHITE).setFont(font).setCursor(0, 3).print('é ');
  assert.equal(s.getCursorX(), 2);
  assert.ok(s.buffer.every((v) => v === 255));
});

test('GFX fonts: bounds are those of the lit pixels', () => {
  const s = new Surface(40, 40).setFont(font);
  assert.deepEqual(s.getTextBounds(`${RING}${TAIL}`, 2, 10), { x: 2, y: 7, w: 6, h: 5 });
  assert.deepEqual(s.getTextBounds(' ', 2, 10), { x: 2, y: 10, w: 0, h: 0 });
  assert.deepEqual(s.measureText(`${RING}\n${RING} `), { w: 6, h: 12 });
});

test('GFX fonts: ink bounds skip blank bitmaps and empty margins', () => {
  const padded: GFXfont = {
    bitmap: [0, 0b00000110, 0b01000000],
    glyph: [
      [0, 1, 1, 2, 0, -5],
      [1, 4, 4, 5, -2, -3],
    ],
    first: 0x20,
    last: 0x21,
    yAdvance: 6,
  };
  const s = new Surface(32, 24).setFont(padded).setTextSize(2);
  assert.deepEqual(s.getTextBounds(' ', 4, 12), { x: 4, y: 12, w: 0, h: 0 });
  assert.deepEqual(s.getTextBounds(' ! ', 4, 12), { x: 6, y: 8, w: 4, h: 4 });
  assert.equal(s.measureText(' ').w, 4);
  assert.equal(s.setCursor(4, 12).print(' ').getCursorX(), 8);
});

test('GFX fonts: drawText and drawChar take the baseline and leave the cursor', () => {
  const printed = new Surface(16, 16).setFont(font).setCursor(1, 4).print(`${RING}\n`).setCursor(1, 10).print(RING),
    drawn = new Surface(16, 16).setFont(font).setCursor(2, 7).drawText(`${RING} ${RING}`, 1, 4, { width: 8 }),
    single = new Surface(16, 16).setFont(font).drawChar(1, 4, RING);
  assert.deepEqual(rows(drawn), rows(printed));
  assert.deepEqual([drawn.getCursorX(), drawn.getCursorY()], [2, 7]);
  assert.deepEqual(rows(single).slice(0, 4), rows(printed).slice(0, 4));
});

test('GFX fonts: capitals share a baseline when switching in either direction', () => {
  const capital: GFXfont = {
    bitmap: [0b10111110, 0b10000000],
    glyph: [[0, 3, 3, 4, 0, -2]],
    first: 0x48,
    last: 0x48,
    yAdvance: 4,
  };
  for (const size of [1, 2]) {
    const s = new Surface(48, 48).setCursor(0, 20).setTextSize(size);
    const bottom = (start: number) => rows(s).findLastIndex((row) => row.slice(start).includes('#'));
    s.print('H');
    const baseline = bottom(0),
      gfxStart = s.getCursorX();
    s.setFont(capital).setFont(capital).print('H');
    assert.equal(bottom(gfxStart), baseline);
    const builtInStart = s.getCursorX();
    s.setFont().print('H');
    assert.equal(bottom(builtInStart), baseline);
    assert.equal(s.getCursorY(), 20);
  }
});

const header = (extra: string) => `
#ifndef TINY_USE_EXTRA
#define TINY_USE_EXTRA ${extra}
#endif
const uint8_t TinyBitmaps[] PROGMEM = {
  0xF7, 0x80, // '!'
  0xE0,
#if (TINY_USE_EXTRA)
  0x80,
#endif
};
const GFXglyph TinyGlyphs[] PROGMEM = {
  {0, 0, 0, 2, 0, 0},   // 0x20 ' '
  {0, 3, 3, 4, 0, -3},  // 0x21 '!'
  {2, 1, 3, 3, 1, -1},  /* 0x22 '"' { */
#if (TINY_USE_EXTRA)
  {3, 1, 1, 2, 0, -1},
#endif
};
#if (TINY_USE_EXTRA)
#define TINY_LAST 0x23
#else
#define TINY_LAST 0x22
#endif
const GFXfont Tiny_01 PROGMEM = {(uint8_t *)TinyBitmaps, (GFXglyph *)TinyGlyphs, 0x20, TINY_LAST, 6};
`;

test('GFX fonts: a header file is read as the compiler would', () => {
  const read = parseGFXFont(header('0'));
  assert.deepEqual({ ...read, bitmap: Array.from(read.bitmap) }, font);
  assert.equal(parseGFXFont(header('1')).glyph.length, 4);
});

test('GFX fonts: trailing glyphs beyond the declared range are ignored', () => {
  const read = parseGFXFont(header('1').replace('TINY_LAST, 6', '0x22, 6'));
  assert.deepEqual(read.glyph, font.glyph);
  assert.equal(read.last, 0x22);
});

test('GFX fonts: a source that is not a whole font is refused', () => {
  assert.throws(() => parseGFXFont('int main() {}'), SyntaxError);
  assert.throws(() => parseGFXFont(header('0').replace('TINY_LAST, 6', '0x30, 6')), SyntaxError);
});

test('GFX fonts: alignment uses the width of the font', () => {
  const draw = (x: number, align?: 'center' | 'right') =>
    rows(new Surface(16, 8).setFont(font).drawText(`${RING}${TAIL}`, x, 4, { align }));
  assert.deepEqual(draw(16, 'right'), draw(10));
  assert.deepEqual(draw(8, 'center'), draw(5));
});

test('GFX fonts: line edges include earlier strokes and negative bearings', () => {
  const italic: GFXfont = {
    bitmap: [0xff, 0x80],
    glyph: [
      [0, 0, 0, 2, 0, 0],
      [0, 8, 1, 3, -2, 0],
      [1, 1, 1, 2, 0, -1],
    ],
    first: 0x20,
    last: 0x22,
    yAdvance: 3,
  };
  const s = new Surface(16, 8).setFont(italic);
  assert.equal(s.measureText('!"').w, 8);
  assert.equal(s.measureText('!"', { size: 2 }).w, 16);
  assert.equal(s.measureText('! "', { width: 7 }).h, 6);
  assert.equal(rows(s.drawText('!"', 16, 2, { align: 'right' }))[2], '........########');
  assert.equal(rows(s.drawText('!"', 8, 4, { align: 'center' }))[4], '....########....');
  assert.equal(rows(s.drawText('!"', 0, 6))[6], '########........');
});
