import type { Drag, Zone } from '../../src/interact/index.ts';
import { BLACK, gray, INVERSE } from '../../src/index.ts';
import { calm, isWide, margin, oled, Scene } from '../ui/panel.ts';
import { drawGiant, giant, textHeight, write } from '../ui/text.ts';

type Name = 'shadow' | 'fill' | 'blend' | 'lens';
interface Piece extends Zone {
  name: Name;
}

/** Light on light: giant words, and loose pieces that change what is under them. */
export class Light extends Scene {
  override readonly rest = { x: 0, y: 0 };
  private titles = ['LIGHT', 'STACKS'];
  private body =
    'A shadow is black with some alpha. INVERSE flips what is under it. The lens reads the pixels back with ' +
    'getPixels(). Drag the pieces.';
  /** The lens stays in front: it looks at the others from above. */
  override targets: Piece[] = (['shadow', 'fill', 'blend', 'lens'] as const).map((name) => {
    const piece: Piece = {
      name,
      x: 0,
      y: 0,
      w: 0,
      h: 0,
      round: name === 'fill' || name === 'lens',
      drag: (_, e) => this.grab(piece, e),
    };
    return piece;
  });
  private under = new Uint8Array(0);
  private size = { w: 0, h: 0 };
  private view = { titleY: 0, bodyY: 0, bodyW: 0, textSize: 2, dusk: 0 };

  private grab(piece: Piece, e: PointerEvent): Drag {
    const x = e.clientX / oled.pitch - piece.x,
      y = e.clientY / oled.pitch - piece.y;
    if (piece.name !== 'lens')
      this.targets = [...this.targets.filter((p) => p !== piece && p.name !== 'lens'), piece, this.targets.at(-1)!];
    return {
      move: (_, e) => this.move(piece, e.clientX / oled.pitch - x, e.clientY / oled.pitch - y),
      end: () => undefined,
    };
  }

  private move(piece: Piece, x: number, y: number): void {
    piece.x = Math.round(Math.max(0, Math.min(this.size.w - piece.w, x)));
    piece.y = Math.round(Math.max(0, Math.min(this.size.h - piece.h, y)));
  }

  layout(w: number, h: number): number {
    const m = margin(w),
      wide = isWide(w),
      stacked = w < 360,
      titleY = Math.round(h * 0.12),
      tall = giant(this.titles[0], w).height,
      second = titleY + tall + 10,
      bodyY = second + giant(this.titles[1], w).height + 14,
      textSize = w >= 340 ? 2 : 1,
      bodyW = Math.min(w - m * 2, wide ? 210 : 170);
    const words = bodyY + textHeight(this.body, bodyW, textSize),
      height = Math.max(Math.round(h * 2.1), words + h, stacked ? words + 364 : 0);
    this.view = { titleY, bodyY, bodyW, textSize, dusk: Math.max(words + 20, Math.round(height - h * 0.9)) };
    this.rest.x = Math.round(w * 0.62);
    this.rest.y = stacked ? height - 23 : Math.round(h * 1.5);

    const resized = w !== this.size.w || height !== this.size.h;
    this.size = { w, h: height };
    const unit = stacked ? 0.8 : 1,
      at: Record<Name, [x: number, y: number, w: number, h: number]> = {
        shadow: [w * 0.08, stacked ? words + 12 : h * 0.34, 132, 46],
        fill: [w * 0.94 - 150 * unit, stacked ? words + 196 : h * 0.52, 150 * unit, 150 * unit],
        blend: [w * 0.42, stacked ? words + 66 : h * 0.2, 116 * unit, 116 * unit],
        lens: [w * (stacked ? 0.04 : 0.24), stacked ? words + 132 : h * 0.66, 90, 90],
      };
    for (const piece of this.targets) {
      const [x, y, pw, ph] = at[piece.name].map(Math.round);
      piece.w = pw;
      piece.h = ph;
      // stay where they were dragged when only the browser's bars moved
      this.move(piece, resized ? x : piece.x, resized ? y : piece.y);
    }
    return height;
  }

  draw(time: number): void {
    const { w, h } = this.size,
      { titleY, bodyY, bodyW, textSize, dusk } = this.view;
    oled.fillRect(0, 0, w, dusk);
    for (let y = dusk; y < h; y++) oled.drawFastHLine(0, y, w, gray(255 * (1 - (y - dusk) / (h - dusk))));
    drawGiant(this.titles[0], titleY, BLACK);
    drawGiant(this.titles[1], titleY + giant(this.titles[0], w).height + 10, BLACK);
    write(this.body, margin(w), bodyY, bodyW, textSize, BLACK);
    for (const piece of this.targets) this[piece.name](piece, calm.matches ? 0 : time);
  }

  private shadow({ x, y, w, h }: Piece): void {
    oled.fillRect(x + 9, y + 9, w, h, gray(0, 150)).fillRect(x, y, w, h, BLACK);
    write('fillRect(x, y, w, h,', x + 11, y + 9, Infinity);
    write('gray(0, 150))', x + 11, y + 23, Infinity);
  }

  /** Four waves that cross, worked out for every pixel. */
  private fill({ x, y, w }: Piece, time: number): void {
    const r = w / 2,
      t = time / 1000;
    for (let j = 0; j < w; j++) {
      const half = Math.sqrt(Math.max(0, r * r - (j + 0.5 - r) ** 2));
      for (let i = Math.ceil(r - half); i < r + half; i++) {
        const wave =
          Math.sin(i * 0.05 + t) +
          Math.sin(j * 0.06 - t * 0.8) +
          Math.sin((i + j) * 0.04 + t * 0.6) +
          Math.sin(Math.hypot(i - r, j - r) * 0.09 - t * 1.4);
        oled.drawPixel(x + i, y + j, gray(128 + 180 * Math.sin(wave * 2)));
      }
    }
    const left = Math.round(x + r - 45),
      top = Math.round(y + r - 15);
    oled.fillRect(left, top, 90, 30, BLACK);
    write('drawPixel(x, y,', left + 6, top + 1, Infinity);
    write('gray(wave))', left + 6, top + 14, Infinity);
  }

  private blend({ x, y, w, h }: Piece): void {
    const top = y + (h >> 1) - 14;
    oled.fillRect(x, y, w, h, INVERSE);
    write('fillRect(...,', x + (w >> 1) - 30, top, Infinity, 1, INVERSE);
    write('INVERSE)', x + (w >> 1) - 23, top + 13, Infinity, 1, INVERSE);
  }

  /** Shows what is under its middle twice as large. */
  private lens({ x, y, w }: Piece): void {
    const r = w >> 1,
      half = r >> 1,
      side = half * 2 + 1,
      cx = x + r,
      cy = y + r;
    if (this.under.length !== side * side) this.under = new Uint8Array(side * side);
    oled.getPixels(cx - half, cy - half, side, side, this.under);
    for (let j = -r; j < r; j++) {
      const reach = Math.floor(Math.sqrt(r * r - j * j));
      for (let i = -reach; i < reach; i++)
        oled.drawPixel(cx + i, cy + j, gray(this.under[((j >> 1) + half) * side + (i >> 1) + half]));
    }
    oled.drawCircle(cx, cy, r, BLACK).drawCircle(cx, cy, r - 1, gray(136));
  }
}
