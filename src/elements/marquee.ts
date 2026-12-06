import type { PaintInfo } from '../plugin/paint.ts';
import { measure, type Surface } from '../core/paint/surface.ts';
import { BowledElement } from './base.ts';

/** `<bowled-marquee speed="40">text</bowled-marquee>`: scrolling text; the DOM text stays put for AT. */
export class BowledMarquee extends BowledElement {
  static override observedAttributes = ['speed'];
  override bowledOpaque = true;

  get speed(): number {
    return this.num('speed', 40);
  }
  set speed(v: number) {
    this.setAttr('speed', v);
  }

  override connectedCallback(): void {
    this.style.display = 'block';
    this.style.overflow = 'hidden';
    this.style.whiteSpace = 'nowrap';
  }

  override attributeChangedCallback(): void {
    if (this.isConnected) this.repaint();
  }

  /** Text and width, kept between frames: they only change with the content or the font. */
  private line = { src: '', scale: 0, bold: false, text: '', tw: 0 };

  protected override updateSize(): void {}

  paint(s: Surface, { w, now, ink, scale, bold }: PaintInfo): void {
    const src = this.textContent ?? '',
      o = { scale, bold },
      m = this.line;
    if (src !== m.src || scale !== m.scale || bold !== m.bold) {
      const text = src.trim().replace(/\s+/g, ' ');
      this.line = { src, scale, bold, text, tw: measure(text, o) };
    }
    const { text, tw } = this.line;
    if (s.still || !tw) {
      s.text(text, 0, 0, ink, o);
      return;
    }
    const span = tw + 24 * scale,
      speed = this.speed;
    for (let x = -(Math.floor((now * speed) / 1000) % span); x < w; x += span) s.text(text, x, 0, ink, o);
    s.again(1000 / Math.max(1, Math.min(60, speed)));
  }
}
