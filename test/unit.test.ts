import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BLACK, INVERSE, WHITE, gray } from '../src/color.ts';
import { coverage, registerGlyph } from '../src/font/glyphs.ts';
import { quantize } from '../src/image.ts';
import { Surface, type Point } from '../src/surface.ts';

/** Rows of a surface as text: `#` lit, `.` dark. */
const rows = (s: Surface) =>
  Array.from({ length: s.height }, (_, y) =>
    Array.from({ length: s.width }, (_, x) => (s.getPixel(x, y) > 127 ? '#' : '.')).join(''),
  );

const lit = (s: Surface) => s.buffer.filter((v) => v > 0).length;

test('rectangles: filled, outlined and rounded', () => {
  const s = new Surface(6, 4).drawRect(0, 0, 6, 4);
  assert.deepEqual(rows(s), ['######', '#....#', '#....#', '######']);
  s.clearDisplay().fillRect(1, 1, 3, 2);
  assert.deepEqual(rows(s), ['......', '.###..', '.###..', '......']);
  s.clearDisplay().drawRoundRect(0, 0, 6, 4, 2);
  assert.equal(s.getPixel(0, 0), 0);
  assert.equal(s.getPixel(0, 1), 255);
});

test('circles are symmetric, and the outline is the border of the disc', () => {
  for (let r = 0; r < 12; r++) {
    const disc = new Surface(31, 31).fillCircle(15, 15, r),
      ring = new Surface(31, 31).drawCircle(15, 15, r);
    assert.deepEqual(rows(disc), rows(disc).reverse());
    for (let y = 1; y < 30; y++)
      for (let x = 1; x < 30; x++) {
        const inside = disc.getPixel(x, y) > 0,
          border = inside && [-1, 1].some((d) => !disc.getPixel(x + d, y) || !disc.getPixel(x, y + d));
        if (ring.getPixel(x, y)) assert.ok(inside, `radius ${r}`);
        if (border) assert.ok(ring.getPixel(x, y), `radius ${r}: hole at ${x},${y}`);
      }
  }
});

test('INVERSE flips every pixel of a shape exactly once', () => {
  const shapes: ((s: Surface, c: number) => void)[] = [
    (s, c) => s.fillRect(2, 2, 9, 7, c),
    (s, c) => s.drawRect(2, 2, 9, 7, c),
    (s, c) => s.drawRect(2, 2, 1, 1, c),
    (s, c) => s.drawRoundRect(1, 1, 14, 11, 5, c),
    (s, c) => s.fillRoundRect(1, 1, 14, 11, 5, c),
    (s, c) => s.drawCircle(8, 8, 6, c),
    (s, c) => s.fillCircle(8, 8, 6, c),
    (s, c) => s.drawEllipse(8, 8, 7, 3, c),
    (s, c) => s.fillTriangle(1, 1, 14, 4, 6, 14, c),
    (s, c) => s.drawTriangle(1, 1, 14, 2, 6, 14, c),
    (s, c) => s.drawTriangle(1, 1, 14, 1, 14, 4, c),
  ];
  for (const [i, shape] of shapes.entries()) {
    const white = new Surface(16, 16),
      inverse = new Surface(16, 16);
    shape(white, WHITE);
    shape(inverse, INVERSE);
    assert.deepEqual(rows(inverse), rows(white), `shape ${i}`);
    const translucent = new Surface(16, 16);
    shape(translucent, gray(255, 128));
    assert.deepEqual(
      translucent.buffer,
      white.buffer.map((v) => v && 128),
      `shape ${i}`,
    );
    shape(inverse, INVERSE);
    assert.equal(lit(inverse), 0, `shape ${i}`);
  }
});

test('lines and triangles include their ends', () => {
  const s = new Surface(5, 5).drawLine(0, 0, 4, 4);
  assert.deepEqual(rows(s), ['#....', '.#...', '..#..', '...#.', '....#']);
  s.clearDisplay().fillTriangle(0, 0, 4, 0, 0, 4);
  assert.deepEqual(rows(s), ['#####', '####.', '###..', '##...', '#....']);
});

test('shapes are clipped, and coordinates start from the origin', () => {
  const s = new Surface(8, 8).setClip(2, 2, 4, 4).fillScreen();
  assert.equal(lit(s), 16);
  s.clearDisplay().clearClip().setOrigin(6, 6).fillRect(0, 0, 9, 9);
  assert.equal(lit(s), 4);
  s.drawLine(-100, -100, 100, 100);
  assert.equal(s.getPixel(-6, -6), 255);
});

test('greys and opacity blend over what is there', () => {
  const s = new Surface(1, 1).drawPixel(0, 0, gray(100));
  assert.equal(s.getPixel(0, 0), 100);
  s.drawPixel(0, 0, gray(200, 128));
  assert.equal(s.getPixel(0, 0), 150);
  s.drawPixel(0, 0, BLACK);
  assert.equal(s.getPixel(0, 0), 0);
});

test('bitmaps: Adafruit bytes are read from the high bit, XBM from the low one', () => {
  const s = new Surface(10, 1).drawBitmap(0, 0, [0b10000000, 0b01000000], 10, 1);
  assert.deepEqual(rows(s), ['#........#']);
  s.clearDisplay().drawXBitmap(0, 0, [0b00000001, 0b00000010], 10, 1);
  assert.deepEqual(rows(s), ['#........#']);
});

test('bitmap clipping reads only visible columns and keeps the original row stride', () => {
  const s = new Surface(6, 2).setClip(1, 0, 3, 2).setOrigin(2, 0);
  const bytes = new Proxy([0, 0x80, 0, 0, 0x20, 0], {
    get(target, key) {
      assert.ok(key === '1' || key === '4');
      return target[Number(key)];
    },
  });
  s.drawBitmap(-9, 0, bytes, 19, 2).setOrigin(0, 0);
  assert.deepEqual(rows(s), ['.#....', '...#..']);
  s.drawXBitmap(0, 0, [], Infinity, 1);
});

test('printed glyphs wrap when their styled ink would cross the edge', () => {
  const wrapped = new Surface(12, 24).setTextStyle({ bold: true }).print('AA');
  assert.equal(wrapped.getCursorY(), 12);
  const exact = new Surface(13, 24).setTextStyle({ bold: true }).print('AA');
  assert.equal(exact.getCursorY(), 0);
});

test('text: the cursor advances, wraps and matches the measured bounds', () => {
  const s = new Surface(20, 40).print('ab\ncd');
  assert.ok(lit(s) > 0);
  assert.equal(s.getCursorY(), 12);
  assert.deepEqual(s.getTextBounds('ab\ncd', 0, 0), { x: 0, y: 0, w: s.getCursorX(), h: 24 });
  s.clearDisplay().print('wwwww');
  assert.ok(s.getCursorY() > 0, 'wrapped');
  s.setTextWrap(false).clearDisplay().print('wwwww');
  assert.equal(s.getCursorY(), 0);
  s.setTextSize(2).clearDisplay().println('a');
  assert.deepEqual([s.getCursorX(), s.getCursorY()], [0, 24]);
});

test('text background covers what was behind', () => {
  const s = new Surface(12, 12).fillScreen().setTextColor(WHITE, BLACK).print(' ');
  assert.equal(s.getPixel(0, 0), 0);
});

test('drawText breaks lines between words, in a column, and measureText agrees', () => {
  const s = new Surface(60, 60).setCursor(3, 4),
    width = s.measureText('one two').w;
  assert.deepEqual(s.measureText('one two three', { width }), { w: width, h: 24 });
  assert.equal(s.measureText('one two three', { width: 1 }).h, 36, 'a long word stays whole');
  assert.equal(s.measureText('a\n\nb', { size: 2, lineHeight: 20 }).h, 60);
  assert.deepEqual(s.measureText(''), { w: 0, h: 12 });

  s.drawText('one two three', 10, 5, { width });
  const lines = new Surface(60, 60).setCursor(10, 5).print('one two').setCursor(10, 17).print('three');
  assert.deepEqual(s.buffer, lines.buffer);
  assert.deepEqual([s.getCursorX(), s.getCursorY()], [3, 4]);
});

test('broken lines follow the text style', () => {
  const s = new Surface(),
    { w: width } = s.measureText('ill ill');
  assert.equal(s.measureText('ill ill', { width }).h, 12);
  assert.equal(s.setTextStyle({ mono: true }).measureText('ill ill', { width }).h, 24);
});

test('text is clipped at every edge as other shapes are', () => {
  const whole = new Surface(40, 40).drawChar(10, 10, 'R', WHITE, 2),
    part = new Surface(40, 40).setClip(12, 18, 5, 7).drawChar(10, 10, 'R', WHITE, 2);
  for (let y = 0; y < 40; y++)
    for (let x = 0; x < 40; x++) {
      const inside = x >= 12 && x < 17 && y >= 18 && y < 25;
      assert.equal(part.getPixel(x, y), inside ? whole.getPixel(x, y) : 0);
    }
});

test('getPixels reads back an area, dark where there is no buffer', () => {
  const s = new Surface(4, 3).setOrigin(1, 0).drawPixel(0, 0, gray(90)).drawPixel(2, 2, gray(40));
  assert.deepEqual([...s.getPixels(0, 0, 3, 3)], [90, 0, 0, 0, 0, 0, 0, 0, 40]);
  assert.deepEqual([...s.getPixels(-2, -1, 3, 2, new Uint8Array(6).fill(7))], [0, 0, 0, 0, 0, 90]);
  assert.deepEqual([...s.getPixels(50, 50, 2, 1)], [0, 0]);
});

test('drawSurface copies at a whole scale, within the clip area', () => {
  const source = new Surface(2, 2).drawPixel(0, 0).drawPixel(1, 1),
    s = new Surface(6, 5).drawSurface(source, 1, 0, { scale: 2 });
  assert.deepEqual(rows(s), ['.##...', '.##...', '...##.', '...##.', '......']);
  s.clearDisplay().setClip(2, 1, 2, 2).drawSurface(source, 1, 0, { scale: 2 });
  assert.deepEqual(rows(s), ['......', '..#...', '...#..', '......', '......']);
  s.clearClip().fillScreen().setOrigin(-1, 0).drawSurface(source, 0, 0);
  assert.equal(s.getPixel(1, 0), 0, 'black is copied too');
});

test('glyphs of your own can be added and removed', () => {
  const before = coverage().length,
    remove = registerGlyph('Ж', 'l');
  assert.equal(coverage().length, before + 1);
  remove();
  assert.equal(coverage().length, before);
  assert.throws(() => registerGlyph('ab', '0'), TypeError);
});

test('pictures become colours with their opacity', () => {
  const rgba = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 0]);
  assert.deepEqual([...quantize(rgba, 2, 1, { dither: 'none', levels: 256, contrast: 1 })], [0xffff, 0]);
});

test('lines and triangles with points at infinity, or very far, come to an end', () => {
  const s = new Surface(32, 16);
  for (const v of [NaN, Infinity, -Infinity])
    s.drawLine(v, 0, 5, 5).drawTriangle(0, 0, v, 5, 9, 9).fillTriangle(0, 0, 9, v, 9, 9);
  assert.equal(lit(s), 0);
  s.drawLine(-1e12, 3, 1e12, 3);
  assert.deepEqual(rows(s)[3], '#'.repeat(32));
  s.clearDisplay().fillTriangle(-1e9, -1e9, 1e9, -1e9, 0, 1e9);
  assert.equal(lit(s), 32 * 16);
});

test('spaces of any kind are spaces, and what is not meant to be seen is not drawn', () => {
  const s = new Surface(64, 12),
    width = (text: string) => s.measureText(text).w;
  for (const space of ['\u00a0', '\u2009', '\u202f']) assert.equal(width(`1${space}2`), width('1 2'));
  for (const hidden of ['\u00ad', '\u200d', '\ufeff', '\ufe0f']) assert.equal(width(`♥${hidden}`), width('♥'));
  s.drawChar(0, 0, '\u202f').drawChar(0, 0, '\ufe0f');
  assert.equal(lit(s), 0);
  assert.equal(width('漢'), width('□'));
});

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => String.fromCharCode(from + i));

test('the font covers ASCII, Latin-1 and typographic punctuation, and draws a box for the rest', () => {
  assert.deepEqual(coverage(), [
    ...range(0x20, 0x7e),
    // not the no-break space, which is a space, nor the soft hyphen, which is not seen
    ...range(0xa1, 0xac),
    ...range(0xae, 0xff),
    ...'–—‘’“”…€',
  ]);
  const draw = (text: string) => rows(new Surface(64, 12).print(text));
  assert.deepEqual(draw('į'), draw('□'));
  assert.deepEqual(draw('cafe\u0301.txt'), draw('café.txt'), 'a letter and its accent are one character');
});

test('an accented letter is its base letter with a mark outside it', () => {
  const draw = (ch: string, bold = false) => rows(new Surface(8, 12).setTextStyle({ bold }).drawText(ch, 0, 0));
  for (const ch of 'ÀÉÑÖÛ') assert.deepEqual(draw(ch).slice(3, 10), draw(ch.normalize('NFD')[0]).slice(3, 10), ch);
  for (const ch of 'àéñöû') assert.deepEqual(draw(ch).slice(5, 10), draw(ch.normalize('NFD')[0]).slice(5, 10), ch);
  assert.deepEqual(draw('Ñ', true).slice(3, 10), draw('N', true).slice(3, 10), 'hand-tuned bold');
});

test('measured text is as wide as its ink', () => {
  for (const bold of [false, true]) {
    const s = new Surface(64, 12).setTextStyle({ bold }).drawText('HM', 0, 0),
      ink = Math.max(...rows(s).map((row) => row.lastIndexOf('#') + 1));
    assert.equal(s.measureText('HM').w, ink);
  }
});

test('drawChar rounds its size as the rest of the text does', () => {
  for (const size of [0, 1.5, 2.2])
    assert.deepEqual(
      rows(new Surface(24, 36).drawChar(0, 0, 'A', WHITE, size)),
      rows(new Surface(24, 36).drawText('A', 0, 0, { size })),
    );
});

test('shapes as large as infinity cost no more than the rows of the panel', () => {
  const s = new Surface(32, 16);
  s.fillRect(0, 0, 10, Infinity);
  assert.equal(lit(s), 10 * 16);
  s.clearDisplay().fillRect(0, -1e15, 10, 2e15);
  assert.equal(lit(s), 10 * 16);
  // these must only come back
  s.drawRoundRect(0, 0, 10, 1e12, 3).fillRoundRect(0, -1e12, 10, Infinity, 3);
  s.fillEllipse(5, 5, 4, 1e12).drawEllipse(5, 5, 4, Infinity).drawBitmap(0, 0, [], 8, 1e12);
  s.fillArc(5, 5, 1e12, 0, 1);
});

test('polygons are filled by the even-odd rule, and no pixel twice', () => {
  const s = new Surface(12, 12),
    square: Point[] = [[1, 1], [10, 1], [10, 10], [1, 10]], // prettier-ignore
    arrow: Point[] = [[0, 0], [11, 0], [11, 11], [6, 4], [0, 11]]; // prettier-ignore
  s.fillPolygon(square);
  assert.equal(lit(s), 100);
  s.clearDisplay().fillPolygon(arrow);
  const once = s.buffer.slice();
  s.clearDisplay().fillPolygon(arrow, INVERSE);
  assert.deepEqual(s.buffer, once);
  assert.equal(s.getPixel(6, 9), 0);
  assert.equal(s.getPixel(1, 9), 255);
});

test('arcs go clockwise, and leave out the inner radius', () => {
  const s = new Surface(21, 21).fillArc(10, 10, 8, 0, Math.PI / 2);
  assert.ok(s.getPixel(17, 11) && s.getPixel(11, 17));
  assert.ok(!s.getPixel(3, 9) && !s.getPixel(11, 3));
  s.clearDisplay().fillArc(10, 10, 8, 0, 2 * Math.PI, WHITE, 4);
  assert.ok(s.getPixel(17, 10) && !s.getPixel(10, 10));
});

test('an empty arc draws nothing, and any other slice has its tip', () => {
  const s = new Surface(13, 13);
  for (const angle of [0, Math.PI / 2, Math.PI, -Math.PI / 2])
    s.fillArc(6, 6, 5, angle, angle).fillArc(6, 6, 5, angle, angle, WHITE, 2);
  assert.equal(lit(s), 0);
  s.fillArc(6, 6, 5, Math.PI / 2, Math.PI);
  assert.ok(s.getPixel(6, 6) && s.getPixel(5, 6) && s.getPixel(6, 7));
});

test('a part of a surface that starts between two pixels is copied from the nearest', () => {
  const source = new Surface(8, 1);
  for (let x = 0; x < 8; x++) source.drawPixel(x, 0, gray(100 + x));
  const copy = (x: number) =>
    new Surface(3, 1).fillScreen(gray(50)).drawSurface(source, 0, 0, { from: { x, y: 0.2, w: 3, h: 1 } }).buffer;
  assert.deepEqual([...copy(1.5)], [102, 103, 104]);
  assert.deepEqual(copy(1.4), copy(1));
});

test('copies can be turned, keyed, faded, mixed and cut out', () => {
  // an L: the column on the left and the row at the bottom
  const sprite = new Surface(3, 3).drawFastVLine(0, 0, 3).drawFastHLine(0, 2, 3),
    s = new Surface(3, 3),
    picture = () => rows(s);
  s.drawSurface(sprite, 0, 0, { angle: Math.PI / 2 });
  assert.deepEqual(picture(), ['###', '#..', '#..']);
  s.fillScreen(gray(100)).drawSurface(sprite, 0, 0, { key: 0 });
  assert.deepEqual([s.getPixel(0, 0), s.getPixel(1, 0)], [255, 100]);
  s.fillScreen(gray(100)).drawSurface(sprite, 0, 0, { alpha: 0 });
  assert.equal(s.getPixel(0, 0), 100);
  s.fillScreen(gray(100)).drawSurface(sprite, 0, 0, { blend: 'add' });
  assert.deepEqual([s.getPixel(0, 0), s.getPixel(1, 0)], [255, 100]);
  s.clearDisplay().drawSurface(sprite, 0, 0, { from: { x: 0, y: 2, w: 3, h: 1 } });
  assert.deepEqual(picture(), ['###', '...', '...']);
});

test('sizes between two pixels are rounded, everywhere in the same way', () => {
  const s = new Surface(16, 16),
    ones = new Uint8Array(200).fill(255),
    size = (draw: () => Surface) => (s.clearDisplay(), lit(draw()));
  assert.equal(
    size(() => s.drawBitmap(0, 0, ones, 8.4, 7.6)),
    64,
  );
  assert.equal(
    size(() => s.drawPixels(0, 0, 8.4, 7.6, ones)),
    64,
  );
  assert.deepEqual([...s.fillScreen().getPixels(0, 0, 3.4, 1.6)], [255, 255, 255, 255, 255, 255]);
  const odd = new Surface(10.4, 3.6);
  assert.deepEqual([odd.width, odd.height, odd.buffer.length], [10, 4, 40]);
});

test('bold text of any size is measured as wide as its ink', () => {
  for (const size of [1, 2, 3, 4]) {
    const s = new Surface(80, 48).setTextStyle({ bold: true }).drawText('HM', 0, 0, { size }),
      ink = Math.max(...rows(s).map((row) => row.lastIndexOf('#') + 1));
    assert.equal(s.measureText('HM', { size }).w, ink, `size ${size}`);
  }
});

test('measured width does not depend on which digit, or which monospaced letter, comes last', () => {
  for (const bold of [false, true])
    for (const size of [1, 2, 3, 4]) {
      const s = new Surface(8, 8).setTextStyle({ bold }),
        width = (text: string) => s.measureText(text, { size }).w;
      for (const digit of '123456789') assert.equal(width(`1${digit}`), width('10'), `${digit} at size ${size}`);
      s.setTextStyle({ bold, mono: true });
      for (const ch of 'il1.') assert.equal(width(`m${ch}`), width('mm'), `${ch} at size ${size}`);
    }
});

test('a joining glyph extends into the spacing when measuring and wrapping bold text', (t) => {
  t.after(registerGlyph('─', 'v'));
  const s = new Surface(40, 48).setTextStyle({ bold: true }).setTextSize(2);
  assert.deepEqual(s.measureText('H ─'), { w: 37, h: 24 });
  assert.deepEqual(s.measureText('H ─\u200d', { width: 37 }), { w: 37, h: 24 });
  assert.deepEqual(s.measureText('H ─', { width: 35 }), { w: 13, h: 48 });
  s.drawText('H ─', 0, 0, { width: 35 });
  assert.equal(s.getPixel(36, 0), 0);
  assert.equal(s.getPixel(12, 24), 255);
});

test('a bitmap with a background draws every pixel once', () => {
  const s = new Surface(10, 1).drawBitmap(0, 0, [0b11001000, 0b01000000], 10, 1, INVERSE, gray(255, 128));
  assert.deepEqual([...s.buffer], [255, 255, 128, 128, 255, 128, 128, 128, 128, 255]);
});

test('a frame of a sprite sheet is cut at the edges of the sheet, at any scale', () => {
  const sheet = new Surface(3, 1).drawPixel(0, 0, gray(10)).drawPixel(1, 0, gray(20)).drawPixel(2, 0, gray(30)),
    copy = (x: number, scale: number, key?: number) =>
      [...new Surface(6, 1).fillScreen(gray(1)).drawSurface(sheet, 0, 0, { from: { x, y: 0, w: 3, h: 1 }, scale, key }).buffer]; // prettier-ignore
  assert.deepEqual(copy(1, 1), [20, 30, 1, 1, 1, 1]);
  assert.deepEqual(copy(-1, 2), [1, 1, 10, 10, 20, 20]);
  assert.deepEqual(copy(0, 2, 20), [10, 10, 1, 1, 30, 30]);
});

test('drawText aligns every line on x', () => {
  const draw = (text: string, x: number, align?: 'left' | 'center' | 'right') =>
      new Surface(64, 24).drawText(text, x, 0, { align }).buffer,
    { w } = new Surface().measureText('Hi'),
    { w: narrow } = new Surface().measureText('l');
  assert.deepEqual(draw('Hi', 5, 'left'), draw('Hi', 5));
  assert.deepEqual(draw('Hi', 64, 'right'), draw('Hi', 64 - w));
  assert.deepEqual(draw('Hi', 32, 'center'), draw('Hi', 32 - (w >> 1)));
  const lines = new Surface(64, 24).drawText('Hi', 64 - w, 0).drawText('l', 64 - narrow, 12);
  assert.deepEqual(draw('Hi\nl', 64, 'right'), lines.buffer);
});
