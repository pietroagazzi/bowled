import { sketches } from './sketches.ts';
import { BLACK, Surface } from '../../src/index.ts';
import { calm, margin, oled, Scene } from '../ui/panel.ts';
import { textHeight, textWidth, write } from '../ui/text.ts';
import { smooth } from '../ui/math.ts';
import { pinned } from '../../src/scroll/index.ts';

const LINE = 12;
/** Light of a dot that is off, as on the panel itself. */
const OFF = 14;

/** Falls into a wall of code as it scrolls, until one dot of one letter fills the screen. */
export class Dive extends Scene {
  private captions = ['A sketch, as you would write it.', 'Every letter, five dots by seven.', 'Every dot, a light.'];
  private wall = new Surface();
  private picture = new Uint8Array(0);
  private focus = { x: 0, y: 0 };
  private drawn = -1;

  layout(w: number, h: number): number {
    if (this.wall.width !== w || this.wall.height !== h) this.write(w, h);
    // with reduced motion there is nothing to fall through
    return calm.matches ? h : Math.round(h * 4.2);
  }

  private write(w: number, h: number): void {
    const wall = (this.wall = new Surface(w, h).setTextWrap(false).setTextStyle({ mono: true })),
      text = Object.values(sketches).join(' ').replace(/\s+/g, ' '),
      chars = Math.ceil(w / 6);
    this.picture = new Uint8Array(w * h);
    this.drawn = -1;
    for (let y = 0, at = 0; y < h; y += LINE, at += chars) {
      const from = at % text.length;
      wall.setCursor(0, y).print((text + text).slice(from, from + chars));
    }
    let least = Infinity;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const d = (x - w / 2) ** 2 + (y - h / 2) ** 2;
        if (d < least && wall.buffer[y * w + x]) {
          least = d;
          this.focus = { x, y };
        }
      }
  }

  draw(_: number, __: number, scroll: number): void {
    const { width: w, height: h } = this.wall,
      top = pinned(scroll, this.height, h),
      progress = this.height > h ? top / (this.height - h) : 0;
    if (progress !== this.drawn) {
      this.drawn = progress;
      this.zoom(progress);
    }
    oled.drawPixels(0, top, w, h, this.picture);

    const caption = this.captions[progress < 0.3 ? 0 : progress < 0.62 ? 1 : 2],
      m = margin(w),
      width = w - m * 2 - 12,
      size = textWidth(caption, 2) <= width ? 2 : 1,
      tall = textHeight(caption, width, size) + 6,
      y = top + h - m - tall;
    oled.fillRect(m, y, Math.min(width, textWidth(caption, size)) + 12, tall, BLACK);
    write(caption, m + 6, y + 2, width, size);
  }

  private zoom(progress: number): void {
    const { wall, focus, picture } = this,
      { width: w, height: h } = wall;
    // the last stretch holds on white, so that the next scene starts from it
    const t = Math.min(1, Math.max(0, progress - 0.06) / 0.86),
      zoom = Math.exp(smooth(0, 1, t) * Math.log(Math.hypot(w, h) * 1.2)),
      ease = Math.min(1, t * 2),
      cx = focus.x + 0.5 + (w / 2 - focus.x - 0.5) * ease,
      cy = focus.y + 0.5 + (h / 2 - focus.y - 0.5) * ease;
    const cols = new Int32Array(w),
      offs = new Float32Array(w),
      round = zoom > 3.5;
    for (let x = 0; x < w; x++) {
      const u = focus.x + 0.5 + (x + 0.5 - cx) / zoom;
      cols[x] = Math.floor(u);
      offs[x] = (u - cols[x] - 0.5) ** 2;
    }
    for (let y = 0, o = 0; y < h; y++) {
      const v = focus.y + 0.5 + (y + 0.5 - cy) / zoom,
        j = Math.floor(v),
        off = (v - j - 0.5) ** 2;
      for (let x = 0; x < w; x++, o++) {
        const i = cols[x],
          inside = i >= 0 && j >= 0 && i < w && j < h;
        if (round && off + offs[x] > 0.2) picture[o] = 0;
        else picture[o] = inside && wall.buffer[j * w + i] ? 255 : round ? OFF : 0;
      }
    }
  }
}
