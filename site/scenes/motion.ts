import type { Zone } from '../../src/interact/index.ts';
import { effects, fields, type Field, type Pointer } from './fields.ts';
import { BLACK, WHITE } from '../../src/index.ts';
import { calm, isWide, margin, oled, Scene } from '../ui/panel.ts';
import { textHeight, textWidth, write } from '../ui/text.ts';
import { pinned } from '../../src/scroll/index.ts';

/** How each picture comes in. */
const ENTERS: Record<keyof typeof fields, string> = {
  water: 'wipe',
  caustics: 'iris',
  mercury: 'ink',
  stars: 'fade',
};
/** Names step across the screen instead of lining up. */
const STEPS = [0, 0.34, 0.12, 0.52];
/** The names have to stand out from what is behind them. */
const DIMMED = 0.45;
const FIELD_MS = 1000;
const NAME_MS = 700;

interface Row extends Zone {
  name: keyof typeof fields;
  on: boolean;
  /** When its effect started. */
  since: number;
}

/** Four pictures worked out pixel by pixel, and their names. Each comes in its own way, and so does its name. */
export class Motion extends Scene {
  private heading = 'Every pixel, on every frame, in plain JavaScript. Point at one, then stir it.';
  override readonly targets = (Object.keys(fields) as Row['name'][]).map((name) => {
    const play = () => this.play(row),
      row: Row = { name, on: name === 'caustics', x: 0, y: 0, w: 0, h: 0, since: -Infinity, enter: play, press: play };
    return row;
  });
  private field: Field = fields.caustics();
  private effect = 'iris';
  private since = -Infinity;
  private pointer: Pointer = { x: 0, y: 0, inside: false };
  /** The field, and what was there when the last effect started. */
  private light = new Uint8Array(0);
  private before = new Uint8Array(0);
  private shown = new Uint8Array(0);
  private name = new Uint8Array(0);
  private view = { w: 0, h: 0, headY: 0, headW: 0, headSize: 2, size: 6 };

  private play(row: Row): void {
    const now = performance.now();
    if (!row.on) {
      this.before = this.shown.slice();
      this.field = fields[row.name]();
      this.effect = ENTERS[row.name];
      this.since = now;
    } else if (now - row.since < NAME_MS) return;
    row.since = now;
    for (const other of this.targets) other.on = other === row;
  }

  layout(w: number, h: number): number {
    const m = margin(w),
      wide = isWide(w),
      longest = Math.max(...this.targets.map((row) => textWidth(row.name.toUpperCase()))),
      size = Math.min(w >= 400 ? 6 : w >= 267 ? 4 : 3, Math.floor((w - 2 * m) / longest)),
      headSize = w >= 340 ? 2 : 1,
      headW = Math.min(w - m * 2, wide ? 210 : 170),
      headY = Math.round(h * 0.1) + m,
      step = Math.round(size * (wide ? 9.2 : 16));
    let y = headY + textHeight(this.heading, headW, headSize) + m;
    this.targets.forEach((row, i) => {
      row.w = textWidth(row.name.toUpperCase(), size) + m * 2;
      row.x = Math.min(w - row.w, Math.round(w * (!wide && i % 4 === 2 ? 0 : STEPS[i % 4])));
      row.y = y;
      row.h = size * 9;
      y += step;
    });
    const height = Math.max(y + Math.round(h * 0.4), h);
    if (this.light.length !== w * h) {
      this.light = new Uint8Array(w * h);
      this.before = new Uint8Array(w * h);
      this.shown = new Uint8Array(w * h);
    }
    this.view = { w, h, headY, headW, headSize, size };
    return height;
  }

  draw(time: number, _: number, scroll: number): void {
    const { w, h, headY, headW, headSize, size } = this.view,
      top = pinned(scroll, this.height, h),
      { light, before, shown, pointer } = this,
      now = performance.now();
    const row = oled.pointer.y + scroll;
    pointer.x = oled.pointer.x;
    pointer.y = row - top;
    pointer.inside = oled.pointer.inside && row >= 0 && row < this.height;
    this.field(light, w, h, calm.matches ? 4000 : time, pointer);
    const p = calm.matches ? 1 : (now - this.since) / FIELD_MS,
      mix = effects[this.effect];
    if (p >= 1) for (let i = 0; i < light.length; i++) shown[i] = light[i] * DIMMED;
    else
      for (let y = 0, i = 0; y < h; y++)
        for (let x = 0; x < w; x++, i++) {
          const k = mix(x, y, w, h, p);
          shown[i] = before[i] * (1 - k) + light[i] * DIMMED * k;
        }
    oled.drawPixels(0, top, w, h, shown);
    write(this.heading, margin(w), headY, headW, headSize);
    for (const row of this.targets) this.drawRow(row, size, now);
  }

  private drawRow(row: Row, size: number, now: number): void {
    const { x, y, w, h, name, on } = row,
      p = calm.matches ? 1 : (now - row.since) / NAME_MS,
      playing = p < 1;
    if (playing) {
      if (this.name.length < w * h) this.name = new Uint8Array(w * h);
      oled.getPixels(x, y, w, h, this.name);
    }
    if (on) oled.fillRect(x, y, w, h, WHITE);
    // the first three rows of a line are for accents, which capitals do not have
    write(name.toUpperCase(), x + margin(this.view.w), y - size * 2, Infinity, size, on ? BLACK : WHITE);
    if (!playing) return;
    const mix = effects[ENTERS[name]];
    for (let j = 0, i = 0; j < h; j++)
      for (let k = 0; k < w; k++, i++) {
        const shown = mix(k, j, w, h, p);
        // puts back what was there, as much as the effect has not covered yet
        if (shown < 1) oled.drawPixel(x + k, y + j, (Math.round(255 * (1 - shown)) << 8) | this.name[i]);
      }
  }
}
