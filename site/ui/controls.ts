import { BLACK, WHITE, type Color } from '../../src/index.ts';
import type { Zone } from '../../src/interact/index.ts';
import { DIM, oled, page, zones } from './panel.ts';
import { textWidth, write } from './text.ts';

type Press = NonNullable<Zone['press']>;

/** A button. */
export class Control implements Zone {
  static readonly HEIGHT = 16;
  text: string;
  press: Press;
  /** Lit, as the chosen one of a row. */
  on = false;
  x = 0;
  y = 0;
  w = 0;
  h = Control.HEIGHT;

  constructor(text: string, press: Press = () => undefined) {
    this.text = text;
    this.press = press;
  }

  get width(): number {
    return textWidth(this.text) + 10;
  }

  place(x: number, y: number): void {
    this.x = Math.round(x);
    this.y = Math.round(y);
    this.w = this.width;
  }

  draw(): void {
    const { x, y, width: w } = this,
      on = this.on || zones.hovered === this;
    oled.fillRoundRect(x, y, w, Control.HEIGHT, 3, on ? WHITE : BLACK);
    if (!on) oled.drawRoundRect(x, y, w, Control.HEIGHT, 3, DIM);
    // the gaps between lit pixels eat into dark strokes: bold ones hold
    oled
      .setTextStyle({ bold: on })
      .drawText(this.text, x + 5 - (on ? this.text.length >> 1 : 0), y + 1, { size: 1, color: on ? BLACK : WHITE })
      .setTextStyle({});
  }
}

/** Columns on each side of a link that answer too. */
const AROUND = 3;

/** A link that is only words. */
export class Link extends Control {
  static readonly LINE = 14;

  constructor(text: string, href: string) {
    super(text, (e) => {
      if (e.metaKey || e.ctrlKey) open(href, '_blank', 'noopener');
      else if (href.startsWith('#')) page.go(href.slice(1));
      else location.href = href;
    });
    this.h = Link.LINE;
  }

  override get width(): number {
    return textWidth(this.text);
  }

  override place(x: number, y: number): void {
    this.x = Math.round(x) - AROUND;
    this.y = Math.round(y);
    this.w = this.width + AROUND * 2;
  }

  override draw(color: Color = WHITE): void {
    const x = this.x + AROUND;
    write(this.text, x, this.y, Infinity, 1, color);
    if (zones.hovered === this) oled.drawFastHLine(x, this.y + 12, this.width, color);
  }
}

/** Places controls side by side and returns the column after them. */
export function placeRow(row: Control[], x: number, y: number, gap = 4): number {
  for (const control of row) {
    control.place(x, y);
    x += control.width + gap;
  }
  return x;
}
