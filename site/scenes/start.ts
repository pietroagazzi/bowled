import { DIM, margin, Scene } from '../ui/panel.ts';
import { textHeight, textWidth, write } from '../ui/text.ts';
import { Control, Link } from '../ui/controls.ts';

/** How to install it. */
export class Start extends Scene {
  override readonly rest = { x: 0, y: 0 };
  private heading = 'Put one on your page.';
  private command = 'pnpm add @agazzipietro/bowled';
  private code = [
    "import { createBowled } from '@agazzipietro/bowled';",
    'const oled = createBowled();',
    'oled.fillCircle(64, 32, 20).display();',
  ];
  private body =
    'That is all of it. No dependencies, under 20 KiB gzipped, WebGL with a Canvas 2D fallback, any framework or ' +
    'none. No colour either: every hue becomes a level of light. The panel is a canvas, and everything on it is drawn.';
  private copy = new Control('Copy command', () => void this.toClipboard());
  private docs = new Link('Read the docs', 'https://github.com/pietroagazzi/bowled#readme');
  override readonly targets = [this.copy, this.docs];
  private view = {
    m: 0,
    w: 0,
    headY: 0,
    size: 3,
    commandY: 0,
    commandSize: 1,
    codeY: 0,
    bodyY: 0,
    bodyW: 0,
  };

  private async toClipboard(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.command);
      this.copy.text = 'Copied';
    } catch {
      this.copy.text = 'Copy failed';
    }
    setTimeout(() => (this.copy.text = 'Copy command'), 1600);
  }

  layout(w: number, h: number): number {
    const m = margin(w),
      across = w - m * 2,
      size = w >= 340 ? 3 : 2,
      commandSize = textWidth(this.command, 2) <= across ? 2 : 1,
      gap = Math.round(h * 0.07),
      bodyW = Math.min(across, 260);
    const headY = Math.round(h * 0.18),
      commandY = headY + textHeight(this.heading, across, size) + 6,
      copyY = commandY + textHeight(this.command, across, commandSize) + 4,
      codeY = copyY + Control.HEIGHT + gap,
      codeH = this.code.reduce((sum, line) => sum + textHeight(line, across) + 2, 0),
      bodyY = codeY + codeH + gap,
      docsY = bodyY + textHeight(this.body, bodyW) + 8;
    this.view = { m, w: across, headY, size, commandY, commandSize, codeY, bodyY, bodyW };
    this.copy.place(m, copyY);
    this.docs.place(m, docsY);
    const height = docsY + Link.LINE + Math.round(h * 0.24);
    this.rest.x = Math.round(w * 0.82);
    this.rest.y = height - Math.round(h * 0.09);
    return height;
  }

  draw(): void {
    const { m, w, headY, size, commandY, commandSize, codeY, bodyY, bodyW } = this.view;
    write(this.heading, m, headY, w, size);
    write(this.command, m, commandY, w, commandSize);
    this.copy.draw();
    let y = codeY;
    for (const line of this.code) y = write(line, m, y, w) + 2;
    write(this.body, m, bodyY, bodyW, 1, DIM);
    this.docs.draw();
  }
}
