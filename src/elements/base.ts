import type { PaintInfo } from '../plugin/paint.ts';
import type { Paintable } from '../core/scene/scene.ts';
import type { Surface } from '../core/paint/surface.ts';

const Base: typeof HTMLElement = globalThis.HTMLElement ?? (class {} as unknown as typeof HTMLElement); // SSR-safe

/**
 * Base class for elements that draw their own pixels. Subclass it, implement `paint`,
 * register the tag: size comes from the `cols` / `rows` attributes (or from CSS).
 */
export abstract class BowledElement extends Base implements Paintable {
  static observedAttributes: string[] = ['cols', 'rows', 'label'];
  protected defaultCols = 16;
  protected defaultRows = 16;
  protected autoRole = '';
  bowledOpaque = false;

  get cols(): number {
    return this.num('cols', this.defaultCols);
  }
  set cols(v: number) {
    this.setAttr('cols', v);
  }

  get rows(): number {
    return this.num('rows', this.defaultRows);
  }
  set rows(v: number) {
    this.setAttr('rows', v);
  }

  get label(): string | null {
    return this.getAttribute('label');
  }
  set label(v: string | null) {
    this.setAttr('label', v);
  }

  /** Draws in local pixel coordinates; call `s.again(ms)` to be painted again. */
  abstract paint(s: Surface, info: PaintInfo): void;

  bowledPaint(s: Surface, info: PaintInfo): void {
    this.paint(s, info);
  }

  connectedCallback(): void {
    this.classList.add('bowled-el');
    this.updateSize();
    if (this.autoRole) this.applyLabel(this.autoRole);
  }

  attributeChangedCallback(name?: string): void {
    if (!this.isConnected) return;
    if (name === 'label' && this.autoRole) this.applyLabel(this.autoRole, true);
    else this.updateSize();
  }

  /** Asks to be painted again without the DOM being read again. */
  protected repaint(): void {
    this.dispatchEvent(new CustomEvent('bowled:paint', { bubbles: true }));
  }

  protected updateSize(): void {
    this.cells(this.getAttribute('cols') ?? this.defaultCols, this.getAttribute('rows') ?? this.defaultRows);
  }

  /** Sets the size in cells; CSS turns it into the box. */
  protected cells(cols: number | string, rows: number | string): void {
    this.style.setProperty('--bowled-cols', String(cols));
    this.style.setProperty('--bowled-rows', String(rows));
  }

  protected num(name: string, fallback: number): number {
    const v = parseFloat(this.getAttribute(name) ?? '');
    return Number.isFinite(v) ? v : fallback;
  }

  protected setAttr(name: string, value: string | number | null | undefined): void {
    if (value === null || value === undefined || value === '') this.removeAttribute(name);
    else this.setAttribute(name, String(value));
  }

  protected setBool(name: string, value: boolean): void {
    if (value) this.setAttribute(name, '');
    else this.removeAttribute(name);
  }

  /** Decorative unless the author names it. */
  protected applyLabel(role: string, update = false): void {
    if (!update && (this.hasAttribute('role') || this.hasAttribute('aria-hidden'))) return;
    const label = this.getAttribute('label') ?? this.getAttribute('aria-label');
    if (label) {
      this.removeAttribute('aria-hidden');
      this.setAttribute('role', role);
      this.setAttribute('aria-label', label);
    } else {
      this.removeAttribute('role');
      this.removeAttribute('aria-label');
      this.setAttribute('aria-hidden', 'true');
    }
  }
}

export function define(tag: string, ctor: CustomElementConstructor): void {
  if (globalThis.customElements && !customElements.get(tag)) customElements.define(tag, ctor);
}
