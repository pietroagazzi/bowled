import type { Ink } from '../core/paint/ink.ts';
import type { Surface } from '../core/paint/surface.ts';
import type { PointerInfo } from './paint.ts';

/** Draws one frame. `t` is in milliseconds, the pointer in cells from the element's corner. */
export type Program = (s: Surface, t: number, ink: Ink, pointer: PointerInfo) => void;
/** Creates a program for a given size (state lives in the closure). */
export type ProgramFactory = (w: number, h: number) => Program;

/** A value that eases towards its target, whatever the frame rate. */
export function eased(tau: number, start = 0): (target: number, t: number) => number {
  let v = start,
    last = NaN;
  return (target, t) => {
    v += (target - v) * (1 - Math.exp(-(isNaN(last) ? 16 : Math.max(0, t - last)) / tau));
    last = t;
    return v;
  };
}
