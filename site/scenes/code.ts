import { sketches } from './sketches.ts';
import { BLACK, gray, INVERSE, Surface, WHITE } from '../../src/index.ts';
import { calm, DIM, margin, oled, Scene } from '../ui/panel.ts';
import { textHeight, textWidth, write } from '../ui/text.ts';
import { Control, placeRow } from '../ui/controls.ts';

const WIDTH = 128;
const HEIGHT = 64;

/** What a sketch needs of a panel, drawn inside another one. */
class Screen extends Surface {
  readonly pointer = { x: 0, y: 0 };
  /** What `display` last showed. */
  readonly shown = new Surface(WIDTH, HEIGHT);
  tick: (time: number) => void = () => undefined;

  constructor() {
    super(WIDTH, HEIGHT);
  }

  display(): void {
    this.shown.drawSurface(this, 0, 0);
  }

  loop(fn: (time: number) => void): void {
    this.tick = fn;
  }
}

/** The code of the sketches, next to the screen it draws on. */
export class Code extends Scene {
  private heading = 'A few lines.';
  private body = 'Draw, then display. This is all the code there is.';
  private code = '';
  private names = Object.keys(sketches);
  /** One sketch alone leaves nothing to choose. */
  override readonly targets =
    this.names.length > 1 ? this.names.map((name) => new Control(name, () => this.run(name))) : [];
  private screen = new Screen();
  private view = { x: 0, y: 0, w: 0, size: 2, screenX: 0, screenY: 0, scale: 1, codeX: 0, codeY: 0, codeW: 0 };

  constructor() {
    super();
    this.run(this.names[0]);
  }

  /** Runs the very text that is shown. */
  private run(name: string): void {
    const code = sketches[name];
    this.code = code;
    for (const example of this.targets) example.on = example.text === name;
    this.screen = new Screen();
    new Function('oled', 'gray', 'BLACK', 'WHITE', 'INVERSE', code)(this.screen, gray, BLACK, WHITE, INVERSE);
  }

  layout(w: number, h: number): number {
    const m = margin(w),
      across = w - m * 2,
      samples = Object.values(sketches),
      sourceW = Math.max(...samples.map((code) => textWidth(code))),
      wide = across >= WIDTH + 4 + m + sourceW,
      size = w >= 440 ? 3 : 2,
      column = wide ? Math.min(across - m - sourceW, Math.round((across - m) / 2)) : across,
      codeW = wide ? across - m - column : across,
      codeH = Math.max(...samples.map((code) => textHeight(code, codeW))),
      scale = Math.max(1, Math.min(2, Math.floor((column - 4) / WIDTH)));
    const headH = textHeight(this.heading, column, size) + textHeight(this.body, column) + 8,
      screenH = HEIGHT * scale + 4,
      leftH = headH + screenH + (this.targets.length ? 8 + Control.HEIGHT : 0);
    let y = m * 2,
      codeX = m,
      codeY = y + leftH + 14;
    if (wide) {
      h = Math.max(h, Math.max(leftH, codeH) + m * 2);
      y = Math.round((h - leftH) / 2);
      codeX = m + column + m;
      codeY = Math.round((h - codeH) / 2);
    } else h = Math.max(h, codeY + codeH + m * 2);
    const screenX = m + 2,
      screenY = y + headH + 2;
    this.view = { x: m, y, w: column, size, screenX, screenY, scale, codeX, codeY, codeW };
    placeRow(this.targets, m, screenY + screenH + 6);
    return h;
  }

  draw(time: number, _: number, scroll: number): void {
    const { x, y, w, size, screenX, screenY, scale, codeX, codeY, codeW } = this.view,
      { screen } = this;
    screen.pointer.x = (oled.pointer.x - screenX) / scale;
    screen.pointer.y = (oled.pointer.y + scroll - screenY) / scale;
    screen.tick(calm.matches ? 900 : time);

    write(this.body, x, write(this.heading, x, y, w, size), w, 1, DIM);
    oled.drawRoundRect(screenX - 2, screenY - 2, WIDTH * scale + 4, HEIGHT * scale + 4, 2, DIM);
    oled.drawSurface(screen.shown, screenX, screenY, { scale });
    for (const example of this.targets) example.draw();
    write(this.code, codeX, codeY, codeW);
  }
}
