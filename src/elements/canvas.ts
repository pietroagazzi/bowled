import type { PaintInfo } from '../plugin/paint.ts';
import type { Surface } from '../core/paint/surface.ts';
import { BowledElement } from './base.ts';

export type DrawCallback = (s: Surface, info: PaintInfo) => void;

/** `<bowled-canvas cols rows fps>`: a free drawing area on the page lattice. Set `.draw`. */
export class BowledCanvas extends BowledElement {
  static override observedAttributes = ['cols', 'rows', 'fps', 'label'];
  protected override defaultCols = 64;
  protected override defaultRows = 32;
  protected override autoRole = 'img';
  private callback: DrawCallback | null = null;

  get draw(): DrawCallback | null {
    return this.callback;
  }
  set draw(fn: DrawCallback | null) {
    this.callback = fn;
    this.repaint();
  }

  get fps(): number {
    return this.num('fps', 0);
  }
  set fps(v: number) {
    this.setAttr('fps', v > 0 ? v : null);
  }

  paint(s: Surface, info: PaintInfo): void {
    this.callback?.(s, info);
    const fps = this.fps;
    if (fps > 0) s.again(1000 / fps);
  }
}
