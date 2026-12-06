import type { Ink } from '../core/paint/ink.ts';

/** The pointer as an element sees it: cells from its top left corner. */
export interface PointerInfo {
  x: number;
  y: number;
  /** Cells per millisecond. */
  vx: number;
  vy: number;
  /** The pointer is over this element and nothing covers it. */
  inside: boolean;
  /** Pressed, and the press began on this element. */
  held: boolean;
}

/** Elements that paint themselves (custom elements, user painters). */
export interface PaintInfo {
  w: number;
  h: number;
  now: number;
  ink: Ink;
  scale: number;
  bold: boolean;
  pointer: PointerInfo;
}

/** Maps `u, v` in 0-1 to a point. */
export type ParametricSurface = (u: number, v: number) => [x: number, y: number, z: number];
