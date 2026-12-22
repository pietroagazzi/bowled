import { gray, WHITE, type Color } from '../../src/index.ts';
import { marquee } from '../../src/motion/index.ts';
import { hash } from './math.ts';
import { oled } from './panel.ts';

export const textWidth = (text: string, size = 1): number => oled.measureText(text, { size }).w;

/** Large text has no accents to leave room for. */
const leading = (size: number): number => (size > 1 ? 10 : 12) * size;

/** The space under a heading. */
const after = (size: number): number => (size > 1 ? 5 : 0);

export const textHeight = (text: string, width: number, size = 1): number =>
  oled.measureText(text, { width, size, lineHeight: leading(size) }).h + after(size);

/** Draws words broken to fit `width` and returns the row below them. */
export function write(text: string, x: number, y: number, width: number, size = 1, color: Color = WHITE): number {
  oled.drawText(text, x, y, { width, size, lineHeight: leading(size), color });
  return y + textHeight(text, width, size);
}

/** The largest size at which a word fits the panel: a bitmap font has none in between, so it is rarely exact. */
export function giant(text: string, w: number): { size: number; width: number; height: number } {
  const inked = oled.setTextStyle({ bold: true }).measureText(text, { size: 1 }).w,
    size = Math.max(1, Math.floor((w - 16) / inked));
  oled.setTextStyle({});
  return { size, width: inked * size, height: 7 * size };
}

/** Draws a giant word in the middle of the panel. `shown` below 1 leaves out some of its pixels at random. */
export function drawGiant(text: string, y: number, color: Color, shown = 1): void {
  const { size, width, height } = giant(text, oled.width),
    left = Math.round((oled.width - width) / 2),
    behind = shown < 1 ? oled.getPixels(left, y, width, height) : null;
  // capitals start on the fourth row of the line
  oled
    .setTextStyle({ bold: true })
    .drawText(text, left, y - 3 * size, { size, color })
    .setTextStyle({});
  if (!behind) return;
  for (let j = 0, i = 0; j < height; j++)
    for (let x = 0; x < width; x++, i++) if (hash(x, j) >= shown) oled.drawPixel(left + x, y + j, gray(behind[i]));
}

/** A line of large bold letters that never ends. `speed` is in pixels per second. */
export function stream(text: string, y: number, size: number, speed: number, time: number, color: Color): void {
  oled.setTextStyle({ bold: true });
  const offset = (time / 1000) * speed,
    // capitals start on the fourth row of the line
    top = y - 3 * size;
  marquee(oled, text, top, offset, { size, color, gap: oled.measureText(' ', { size }).w });
  oled.setTextStyle({});
}
