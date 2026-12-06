import type { PaintInfo } from '../plugin/paint.ts';
import type { Surface } from '../core/paint/surface.ts';
import { BowledElement } from './base.ts';
import { iconRows, type IconName } from '../registry/icons.ts';

/** `<bowled-icon name="star" size="2" label="Star">`. Decorative when it has no label. */
export class BowledIcon extends BowledElement {
  static override observedAttributes = ['name', 'size', 'label'];
  protected override autoRole = 'img';

  get name(): IconName {
    return this.getAttribute('name') ?? '';
  }
  set name(v: IconName) {
    this.setAttr('name', v);
  }

  get size(): number {
    return Math.max(1, Math.round(this.num('size', 1)));
  }
  set size(v: number) {
    this.setAttr('size', v);
  }

  protected override updateSize(): void {
    const n = 8 * this.size;
    this.cells(n, n);
  }

  override attributeChangedCallback(name?: string): void {
    super.attributeChangedCallback(name);
    if (this.isConnected) this.repaint();
  }

  paint(s: Surface, { w, ink }: PaintInfo): void {
    const rows = iconRows(this.name);
    if (rows) s.bits(0, 0, rows, 8, ink, Math.max(1, Math.round(w / 8)));
  }
}
