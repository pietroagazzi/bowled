import { tween } from '../../src/motion/index.ts';

/** 0 to 1 while `v` goes from `a` to `b`, slow at both ends. */
export const smooth = (a: number, b: number, v: number): number => tween(0, 1, (v - a) / (b - a));

/** Deterministic 0-1 noise for a lattice position. */
export function hash(x: number, y: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
