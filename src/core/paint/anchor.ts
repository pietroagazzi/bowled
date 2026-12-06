/**
 * Maps CSS pixels to lattice cells. Rounding happens relative to an anchor (document,
 * scroller, fixed or sticky box), so neighbours never jitter against each other while scrolling.
 */
export class Anchor {
  px: number;
  py: number;
  cx: number;
  cy: number;
  p: number;
  constructor(px: number, py: number, cx: number, cy: number, p: number) {
    this.px = px;
    this.py = py;
    this.cx = cx;
    this.cy = cy;
    this.p = p;
  }
  x = (v: number): number => this.cx + snap((v - this.px) / this.p);
  y = (v: number): number => this.cy + snap((v - this.py) / this.p);
}

/** Round, biased off .5 so that sub-pixel noise on a half cell cannot flip the result. */
export const snap = (v: number): number => Math.floor(v + 0.5 - 1 / 1024);

/**
 * First cell of the page lattice that reaches into a viewport scrolled by `scroll` CSS px.
 * The remainder is applied by moving the canvas, so scrolling is not quantised to cells.
 */
export const originCell = (scroll: number, pitch: number): number => Math.floor(scroll / pitch + 1 / 1024);

/** Everything a painter needs to know about an element's box, in cells. */
export interface Geometry {
  x: number;
  y: number;
  w: number;
  h: number;
  rect: DOMRect;
  anchor: Anchor;
  pitch: number;
}
