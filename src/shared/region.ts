import type { Clip, Surface } from '../core/paint/surface.ts';

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Identity of a region, to tell whether a cached effect map still fits it. */
export const keyOf = (r: Region): string => `${r.x},${r.y},${r.w},${r.h}`;

/** The part of a region inside a clip; empty regions keep a size of 0. */
export function intersect(r: Region, c: Clip): Region {
  const x = Math.max(r.x, c.x0),
    y = Math.max(r.y, c.y0);
  return { x, y, w: Math.max(0, Math.min(r.x + r.w, c.x1) - x), h: Math.max(0, Math.min(r.y + r.h, c.y1) - y) };
}

/** Clamps a region to the surface. */
export const clampRegion = (s: Surface, r: Region): Region => intersect(r, { x0: 0, y0: 0, x1: s.w, y1: s.h });

/** Copies a region of the surface, into `into` when it has the right size. */
export function snapshot(s: Surface, r: Region, into?: Uint8Array | null): Uint8Array {
  const out = into?.length === r.w * r.h ? into : new Uint8Array(r.w * r.h);
  for (let y = 0; y < r.h; y++) {
    const o = (r.y + y) * s.w + r.x;
    out.set(s.buf.subarray(o, o + r.w), y * r.w);
  }
  return out;
}

export function restore(s: Surface, r: Region, data: Uint8Array): void {
  for (let y = 0; y < r.h; y++) s.buf.set(data.subarray(y * r.w, (y + 1) * r.w), (r.y + y) * s.w + r.x);
}
