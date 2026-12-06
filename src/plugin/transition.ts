import type { Ink } from '../core/paint/ink.ts';
import type { Region } from '../shared/region.ts';

/**
 * A reveal effect tells, for each pixel, *when* it switches on: 0 = first, 1 = last.
 * `x, y` are local to the element, `gx, gy` are lattice coordinates shared by the
 * whole page (use them to keep patterns continuous across components). `ox, oy` is the
 * point the effect starts from: the centre, unless told otherwise.
 */
export interface Effect {
  (x: number, y: number, w: number, h: number, gx: number, gy: number, ox: number, oy: number): number;
  /** Softness of the moving front, as a fraction of the whole run. Default 0.12. */
  soft?: number;
}

/** An effect with options, without touching the function it is made of. */
export function defineEffect({ delay, soft }: { delay: Effect; soft?: number }): Effect {
  return Object.assign(delay.bind(null) as Effect, { soft });
}

/** Where a transition runs. Cells are lattice cells, shared by the whole page. */
export interface TransitionInfo {
  /** The part being written: what is visible of the element. */
  x: number;
  y: number;
  w: number;
  h: number;
  /**
   * The whole element, which may reach beyond that part. Take distances and centres from
   * it, so that they hold still while the element scrolls into view.
   */
  box: Region;
  /** The starting point, from `x, y`: the centre of the element, unless told otherwise. */
  ox: number;
  oy: number;
  /** The display's brightest ink, for highlights. */
  spark: Ink;
}

/**
 * Writes one frame, row by row, one light (0-255) per cell. `from` is what lies behind the
 * element, `to` the same with the element painted on it, `p` the progress from 0 to 1.
 * Every cell of `out` must be written: it holds the previous frame.
 */
export type TransitionFrame = (out: Uint8Array, from: Uint8Array, to: Uint8Array, p: number) => void;

/** Moves an element in or out. Unlike an effect, it decides what each cell shows, not just when. */
export interface Transition {
  /**
   * Returns the frame writer for a region. It runs again whenever the region moves or
   * changes size, scrolling included, so it must be cheap and depend only on its argument.
   */
  prepare(info: TransitionInfo): TransitionFrame;
  /** Milliseconds, when neither the caller nor the element says. Default 700. */
  duration?: number;
}

/** Types a transition where it is written. */
export const defineTransition = (transition: Transition): Transition => transition;
