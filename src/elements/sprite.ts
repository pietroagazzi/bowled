import { PLAIN, rasterize } from '../core/paint/image.ts';
import type { Ink } from '../core/paint/ink.ts';
import type { PaintInfo } from '../plugin/paint.ts';
import type { Surface } from '../core/paint/surface.ts';
import { BowledElement } from './base.ts';

/** `<bowled-sprite src frame-width fps>` or `.frames = [['.##.', …], …]`: frame animation, 1 image px = 1 OLED px. */
export class BowledSprite extends BowledElement {
  static override observedAttributes = ['src', 'frame-width', 'fps', 'paused', 'scale', 'label'];
  protected override autoRole = 'img';
  private sheet: { w: number; h: number; frames: Uint16Array[] } | null = null;
  private art: string[][] | null = null;

  get src(): string | null {
    return this.getAttribute('src');
  }
  set src(v: string | null) {
    this.setAttr('src', v);
  }

  get frameWidth(): number | null {
    const v = parseFloat(this.getAttribute('frame-width') ?? '');
    return Number.isFinite(v) ? v : null;
  }
  set frameWidth(v: number | null) {
    this.setAttr('frame-width', v);
  }

  get fps(): number {
    return this.num('fps', 8);
  }
  set fps(v: number) {
    this.setAttr('fps', v);
  }

  get paused(): boolean {
    return this.hasAttribute('paused');
  }
  set paused(v: boolean) {
    this.setBool('paused', v);
  }

  get scale(): number {
    return Math.max(1, Math.round(this.num('scale', 1)));
  }
  set scale(v: number) {
    this.setAttr('scale', v);
  }

  get frames(): string[][] | null {
    return this.art;
  }
  set frames(f: string[][] | null) {
    this.art = f;
    this.updateSize();
    this.repaint();
  }

  override attributeChangedCallback(name?: string): void {
    if (name === 'src' || name === 'frame-width') this.load();
    super.attributeChangedCallback(name);
    if (this.isConnected) this.repaint();
  }

  private load(): void {
    const src = this.getAttribute('src');
    if (!src) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const h = img.naturalHeight,
        w = this.num('frame-width', h),
        n = Math.max(1, Math.floor(img.naturalWidth / w));
      const all = rasterize(img, img.naturalWidth, h, img.naturalWidth, h, PLAIN);
      const frames = Array.from({ length: n }, (_, f) => {
        const out = new Uint16Array(w * h);
        for (let y = 0; y < h; y++)
          out.set(all.subarray(y * img.naturalWidth + f * w, y * img.naturalWidth + (f + 1) * w), y * w);
        return out;
      });
      this.sheet = { w, h, frames };
      this.updateSize();
      this.repaint();
    };
    img.src = src;
  }

  protected override updateSize(): void {
    const k = this.scale;
    const w = this.sheet?.w ?? Math.max(1, ...(this.art?.[0] ?? ['']).map((r) => r.length)),
      h = this.sheet?.h ?? this.art?.[0]?.length ?? 1;
    this.cells(w * k, h * k);
  }

  paint(s: Surface, { now, ink }: PaintInfo): void {
    const n = this.sheet?.frames.length ?? this.art?.length ?? 0;
    if (!n) return;
    const fps = this.fps,
      k = this.scale;
    const f = this.paused ? 0 : Math.floor((now * fps) / 1000) % n;
    const dot = (x: number, y: number, c: Ink) => s.rect(x * k, y * k, k, k, c);
    if (this.sheet) {
      const { w, frames } = this.sheet;
      frames[f].forEach((c, i) => c >> 8 && dot(i % w, (i / w) | 0, c));
    } else
      this.art![f].forEach((row, y) => {
        for (let x = 0; x < row.length; x++) if (row[x] !== '.' && row[x] !== ' ') dot(x, y, ink);
      });
    if (n > 1 && !this.paused) s.again(1000 / fps);
  }
}
