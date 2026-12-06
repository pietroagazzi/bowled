/** Deterministic 0-1 noise for a lattice position. */
export function hash(x: number, y: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Clamps to 0-1. */
export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export const TAU = Math.PI * 2;
/** One turn of sine in 4096 steps, for code that works with integer phases. */
export const SIN = Float32Array.from({ length: 4096 }, (_, i) => Math.sin((i / 4096) * TAU));
/** Table sine: fields and animations call it hundreds of thousands of times per frame. */
export const sin = (v: number): number => SIN[(v * (4096 / TAU)) & 4095];
