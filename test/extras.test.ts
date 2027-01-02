import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toBitmap, toCArray, toSSD1306, toXBM } from '../src/formats/index.ts';
import { ease, marquee, reveal, transition, tween, type Transition } from '../src/motion/index.ts';
import { Surface } from '../src/surface.ts';
import { createUI } from '../src/ui/index.ts';
import { blankFont, widthOf } from '../src/ui/font.ts';

const lit = (s: Surface) => s.buffer.filter((v) => v > 0).length;

test('a surface goes to the bytes of a display', () => {
  const s = new Surface(10, 9).drawPixel(0, 0).drawPixel(9, 8).drawPixel(1, 2);
  for (const [pack, draw] of [
    [toBitmap, 'drawBitmap'],
    [toXBM, 'drawXBitmap'],
  ] as const)
    // prettier-ignore
    assert.deepEqual(new Surface(10, 9)[draw](0, 0, pack(s), 10, 9).buffer, s.buffer);
  const pages = toSSD1306(s);
  assert.equal(pages.length, 20);
  assert.deepEqual([pages[0], pages[1], pages[19]], [1, 4, 1]);
  assert.match(toCArray(pages, 'page'), /^const uint8_t page\[\] PROGMEM = \{\n  0x01, 0x04,/);
});

test('a whole surface is exported from its corner, wherever its origin is', () => {
  const s = new Surface(16, 2).fillScreen().setOrigin(8, 0);
  assert.deepEqual([...toBitmap(s)], [255, 255, 255, 255]);
  assert.deepEqual([...toBitmap(s, { region: { x: 0, y: 0, w: 8, h: 1 } })], [255]);
});

test('easing and transitions start and end where they should', () => {
  for (const easing of Object.values(ease)) {
    assert.ok(Math.abs(easing(0)) < 1e-9);
    assert.ok(Math.abs(easing(1) - 1) < 1e-9);
  }
  assert.equal(tween(10, 20, 2), 20);
  const from = new Surface(9, 7),
    to = new Surface(9, 7).fillScreen(),
    target = new Surface(9, 7);
  for (const kind of ['fade', 'dissolve', 'wipe', 'iris'] as Transition[]) {
    transition(target, from, to, 0, kind);
    assert.equal(lit(target), 0, kind);
    transition(target, from, to, 1, kind);
    assert.deepEqual(target.buffer, to.buffer, kind);
  }
});

test('a mix of your own leads a transition, and a reveal comes out of black', () => {
  const half = (x: number) => (x < 2 ? 1 : 0),
    from = new Surface(4, 1),
    to = new Surface(4, 1).fillScreen(),
    target = new Surface(4, 1);
  transition(target, from, to, 0.5, half);
  assert.deepEqual([...target.buffer], [255, 255, 0, 0]);
  const shown = (progress: number) => {
    const s = new Surface(9, 7).fillScreen();
    reveal(s, progress);
    return lit(s);
  };
  assert.equal(shown(0), 0);
  assert.ok(shown(0.5) > 0 && shown(0.5) < 63);
  assert.equal(shown(1), 63);
});

test('a marquee repeats after the text and its gap', () => {
  const draw = (offset: number) => {
    const s = new Surface(40, 12);
    marquee(s, 'ab', 0, offset, { gap: 4 });
    return s.buffer;
  };
  const period = new Surface().measureText('ab').w + 4;
  assert.deepEqual(draw(0), draw(period));
  assert.deepEqual(draw(-1), draw(period - 1));
});

test('a marquee fills the row from any origin, spaced by the current text size', () => {
  const draw = (origin: number, offset: number) => {
    const s = new Surface(60, 24).setOrigin(origin, 0);
    marquee(s, 'ab', 0, offset);
    return s.buffer;
  };
  for (const origin of [-20, 20]) assert.deepEqual(draw(origin, 0), draw(0, -origin));
  const sized = new Surface(60, 24).setTextSize(2),
    given = new Surface(60, 24);
  marquee(sized, 'ab', 0, 0);
  marquee(given, 'ab', 0, 0, { size: 2, gap: 16 });
  assert.deepEqual(sized.buffer, given.buffer);
});

test('controls can be imported without a page, and measure text as it is drawn', () => {
  assert.equal(typeof createUI, 'function');
  const surface = new Surface(200, 12);
  for (const text of ['Città di Milano', 'e\u0300', '漢🎳', '\u00ad', ''])
    assert.equal(widthOf(text), surface.getTextBounds(text, 0, 0).w, text);
});

test('the font of the native text fields adds up', () => {
  const file = blankFont(
      new Map([
        [0x1f3b3, 6],
        [65, 5],
      ]),
    ),
    view = new DataView(file.buffer);
  let sum = 0;
  for (let i = 0; i < file.length; i += 4) sum = (sum + view.getUint32(i)) >>> 0;
  assert.equal(sum, 0xb1b0afba);
  assert.equal(file.length % 4, 0);
});
