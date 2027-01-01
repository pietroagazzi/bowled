import type { Figure } from '../figure/figure.ts';
import { version } from '../../package.json';
import { INVERSE } from '../../src/index.ts';
import { DIM, isWide, margin, Scene } from '../ui/panel.ts';
import { drawGiant, giant, textHeight, textWidth, write } from '../ui/text.ts';
import { Link } from '../ui/controls.ts';

/** The name of the library, over whatever comes up behind it. */
export class Title extends Scene {
  override readonly rest = { x: 0, y: 0 };
  private name = 'BOWLED';
  private brand = 'Bowled';
  private claim = 'A pixel display for the web, played on squares of light.';
  private hint = 'Throw the ball. Everything it rolls on is drawn from JavaScript.';
  private figure: Figure;
  private links = [
    new Link('Pixels', '#dive'),
    new Link('Light', '#light'),
    new Link('Motion', '#motion'),
    new Link('Code', '#code'),
    new Link('Lane', '#game-open'),
    new Link('GitHub', 'https://github.com/pietroagazzi/bowled'),
  ];
  private view = { m: 0, hintX: 0, hintY: 0, hintW: 0, claimY: 0, claimW: 0, size: 2, nameY: 0 };

  constructor(figure: Figure) {
    super();
    this.figure = figure;
    this.targets = [figure.handle, ...this.links];
  }

  layout(w: number, h: number): number {
    const m = margin(w),
      wide = isWide(w),
      gap = wide ? 14 : 9;
    const row = this.links.reduce((sum, link) => sum + link.width + gap, -gap),
      brandW = textWidth(`${this.brand} v${version}`);
    // on a phone the links go under the name
    const under = brandW + gap + row > w - m * 2;
    let x = under ? m : w - m - row,
      y = under ? 24 : 5;
    for (const link of this.links) {
      if (x + link.width > w - m) {
        x = m;
        y += Link.LINE + 5;
      }
      link.place(x, y);
      x += link.width + gap;
    }
    const claimW = wide ? Math.min(300, Math.floor(w * 0.46) - m) : w - m * 2,
      size = claimW >= 164 ? 2 : 1,
      hintW = Math.min(170, w - m * 2),
      claimH = textHeight(this.claim, claimW, size),
      hintY = y + 24 + (wide ? 0 : claimH + 4),
      below = hintY + textHeight(this.hint, hintW),
      nameH = giant(this.name, w).height + 2;
    // On a phone give the knot its own space between the copy and the wordmark.
    h = Math.max(h, below + (wide ? claimH + 16 : 94) + nameH);
    const nameY = h - nameH,
      middle = Math.round((below + nameY) / 2),
      side = Math.round(wide ? Math.min(w * 0.54, h * 1.18) : Math.min(w - m * 2, nameY - below - 10)),
      left = Math.round(wide ? w - side : (w - side) / 2),
      top = Math.round(wide ? Math.max(below, h * 0.48) : middle - side / 2);
    this.figure.place(left, top, side);
    const inset = Math.round(side * 0.14);
    Object.assign(this.figure.handle, { x: left + inset, y: top + inset, w: side - inset * 2, h: side - inset * 2 });
    this.view = {
      m,
      hintX: wide ? w - m - Math.min(hintW, textWidth(this.hint)) : m,
      hintY,
      hintW,
      size,
      claimW,
      claimY: wide ? nameY - 8 - claimH : y + 24,
      nameY,
    };
    this.rest.x = Math.round(w * (wide ? 0.24 : 0.14));
    this.rest.y = wide ? Math.round((y + Link.LINE + this.view.claimY) / 2) : middle;
    return h;
  }

  draw(): void {
    const { m, hintX, hintY, hintW, claimY, claimW, size, nameY } = this.view;
    write(this.brand, m, 5, Infinity);
    write(`v${version}`, m + textWidth(`${this.brand} `) + 1, 5, Infinity, 1, DIM);
    for (const link of this.links) link.draw();
    write(this.hint, hintX, hintY, hintW, 1, DIM);
    write(this.claim, m, claimY, claimW, size);
    drawGiant(this.name, nameY, INVERSE);
  }
}
