import type { Region } from '../shared/region.ts';

/** What a field knows besides its position on the lattice. */
export interface FieldFrame {
  /** Milliseconds. */
  t: number;
  /** Disturbance left by the pointer and by presses, about -1 to 1, one value per pixel of the block. */
  bend: Float32Array;
  /** The whole element, in lattice cells: the block may be just its visible part. */
  box: Region;
}

/**
 * Writes the light (0-255) of a `w`×`h` block whose top left pixel is the lattice cell
 * `gx, gy`. A pixel depends on lattice coordinates only, so patterns span components.
 * Working by blocks lets a field compute its rows and columns once instead of per pixel.
 */
export interface Field {
  (out: Uint8Array, w: number, h: number, gx: number, gy: number, f: FieldFrame): void;
}

/** Makes a field out of a plain function returning 0-1. */
export const perPixel =
  (fn: (gx: number, gy: number, t: number, bend: number) => number): Field =>
  (out, w, h, gx, gy, { t, bend }) => {
    for (let y = 0, o = 0; y < h; y++)
      for (let x = 0; x < w; x++, o++) out[o] = Math.min(255, Math.max(0, fn(gx + x, gy + y, t, bend[o]) * 255));
  };
