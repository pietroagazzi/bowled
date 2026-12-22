import { Surface } from '../../src/index.ts';
import { DIM, margin, oled, Scene } from '../ui/panel.ts';
import { textHeight, write } from '../ui/text.ts';

/** A photograph, dithered to the panel. */
export class Picture extends Scene {
  private image = Object.assign(new Image(), { src: 'landscape.jpg' });
  private heading = 'Pictures turn into pixels.';
  private body = 'drawImage() takes an image, a video or a canvas and dithers it to fit.';
  /** Dithering is slow next to copying: it is done once, then kept. */
  private picture: Surface | null = null;
  private view = { w: 0, h: 0, m: 0, textW: 0 };

  layout(w: number, h: number): number {
    const m = margin(w),
      textW = w - m * 2,
      below = textHeight(this.heading, textW, 2) + textHeight(this.body, textW) + m * 2;
    h = Math.max(h, below + 100);
    const pictureH = h - below;
    if (w !== this.view.w || pictureH !== this.view.h) this.picture = null;
    this.view = { w, h: pictureH, m, textW };
    return h;
  }

  draw(): void {
    const { w, h, m, textW } = this.view;
    if (this.image.complete && this.image.naturalWidth) {
      this.picture ??= new Surface(w, h).drawImage(this.image, 0, 0, {
        width: w,
        height: h,
        fit: 'cover',
        px: 0.6,
        py: 0.75,
        contrast: 1.15,
      });
      oled.drawSurface(this.picture, 0, 0);
    }
    write(this.body, m, write(this.heading, m, h + m, textW, 2), textW, 1, DIM);
  }
}
