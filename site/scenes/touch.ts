import { INVERSE } from '../../src/index.ts';
import { calm, isWide, margin, Scene } from '../ui/panel.ts';
import { stream, textHeight, write } from '../ui/text.ts';

/** An object to turn, and what all of this is, in large letters. */
export class Touch extends Scene {
  override readonly rest = { x: 0, y: 0 };
  private phrase = 'draw me * spin me * dither me * invert me * light me * throw me *';
  private sentence =
    'All of this is one canvas, lit one pixel at a time from a few lines of JavaScript. Clear, draw, display: what an ' +
    'Arduino does with its little screen, on a whole page. Drag the object to turn it. Press it to send a wave through it.';
  private view = { m: 0, w: 0, size: 2, y: 0, streamY: 0, streamSize: 6 };

  layout(w: number, h: number): number {
    const m = margin(w),
      wide = isWide(w),
      size = w >= 400 ? 3 : w >= 180 ? 2 : 1,
      streamSize = calm.matches ? 2 : wide ? 6 : 4,
      streamY = Math.round(h * (wide ? 0.48 : 0.3)),
      streamH = calm.matches ? textHeight(this.phrase, w - m * 2, streamSize) : streamSize * 12,
      y = streamY + streamH + Math.round(h * 0.16);
    this.view = { m, w: w - m * 2, size, y, streamY, streamSize };

    const height = y + textHeight(this.sentence, w - m * 2, size) + Math.round(h * 0.3);
    this.rest.x = Math.round(w * 0.84);
    this.rest.y = height - Math.round(h * 0.14);
    return height;
  }

  draw(time: number): void {
    const { m, w, size, y, streamY, streamSize } = this.view;
    if (calm.matches) write(this.phrase, m, streamY, w, streamSize, INVERSE);
    else stream(this.phrase, streamY, streamSize, 70, time, INVERSE);
    write(this.sentence, m, y, w, size);
  }
}
