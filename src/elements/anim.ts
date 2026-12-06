import type { PaintInfo } from '../plugin/paint.ts';
import type { Surface } from '../core/paint/surface.ts';
import { BowledElement } from './base.ts';
import type { Program, ProgramFactory } from '../plugin/program.ts';
import { programOf, type ProgramName } from '../registry/programs.ts';

/** `<bowled-anim program="plasma" cols rows fps speed paused>`: procedural animations. */
export class BowledAnim extends BowledElement {
  static override observedAttributes = ['program', 'cols', 'rows', 'fps', 'speed', 'paused', 'label'];
  protected override defaultCols = 48;
  protected override defaultRows = 32;
  protected override autoRole = 'img';
  private prog: Program | null = null;
  private factory: ProgramFactory | null = null;
  private size = '';
  private time = 0;
  private last = 0;

  get program(): ProgramName {
    return this.getAttribute('program') ?? 'plasma';
  }
  set program(v: ProgramName) {
    this.setAttr('program', v);
  }

  get fps(): number {
    return this.num('fps', 30);
  }
  set fps(v: number) {
    this.setAttr('fps', v);
  }

  get speed(): number {
    return this.num('speed', 1);
  }
  set speed(v: number) {
    this.setAttr('speed', v);
  }

  get paused(): boolean {
    return this.hasAttribute('paused');
  }
  set paused(v: boolean) {
    this.setBool('paused', v);
  }

  override connectedCallback(): void {
    super.connectedCallback();
    // programs answer to the pointer: on touch, swipes across draw and vertical ones still scroll
    this.style.touchAction ||= 'pan-y pinch-zoom';
  }

  override attributeChangedCallback(name?: string): void {
    super.attributeChangedCallback(name);
    if (this.isConnected) this.repaint();
  }

  paint(s: Surface, { w, h, now, ink, pointer }: PaintInfo): void {
    // by factory rather than name: a program registered later takes over
    const factory = programOf(this.program),
      size = `${w}x${h}`;
    if (factory !== this.factory || size !== this.size) {
      this.factory = factory;
      this.size = size;
      this.prog = factory(w, h);
      // a still picture of a simulation has to come from somewhere in its middle
      if (s.still) for (let t = 0; t < 4000; t += 33) this.prog(s, t, ink, pointer);
    }
    const paused = this.paused,
      gap = now - this.last;
    this.last = now;
    if (!paused) this.time += Math.min(100, Math.max(0, gap)) * this.speed;
    this.prog!(s, this.time + 4000, ink, pointer);
    // whoever is touching it deserves every frame
    if (!paused) s.again(pointer.inside ? 0 : 1000 / this.fps);
  }
}
