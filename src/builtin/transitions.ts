import type { Transition } from '../plugin/transition.ts';
import { sin } from '../shared/math.ts';

/** Fast at first, settling at the end. */
const settle = (p: number): number => 1 - (1 - p) ** 3;

/** Slides in from one side. `dx, dy` is the direction of travel. */
const slide = (dx: -1 | 0 | 1, dy: -1 | 0 | 1): Transition => ({
  duration: 450,
  prepare:
    ({ w, h, box }) =>
    (out, from, to, p) => {
      const left = 1 - settle(p),
        ox = Math.round(dx * box.w * left),
        oy = Math.round(dy * box.h * left);
      const y0 = Math.max(0, -oy),
        y1 = Math.min(h, h - oy),
        x0 = Math.max(0, -ox),
        x1 = Math.min(w, w - ox);
      if (y1 <= y0 || x1 <= x0) {
        out.set(from);
        return;
      }
      if (y0 > 0) out.set(from.subarray(0, y0 * w));
      for (let y = y0; y < y1; y++) {
        const row = y * w,
          sRow = (y + oy) * w;
        if (x0 > 0) out.set(from.subarray(row, row + x0), row);
        for (let x = x0; x < x1; x++) {
          const o = row + x,
            i = sRow + x + ox,
            tv = to[i];
          out[o] = tv !== from[i] ? tv : from[o];
        }
        if (x1 < w) out.set(from.subarray(row + x1, row + w), row + x1);
      }
      if (y1 < h) out.set(from.subarray(y1 * w), y1 * w);
    },
});

/** Rows swaying like a reflection, coming to rest. */
const wave: Transition = {
  duration: 800,
  prepare:
    ({ w, h, y: iy, box }) =>
    (out, from, to, p) => {
      const k = settle(p),
        amp = Math.min(12, box.w / 6) * (1 - k),
        dyOff = iy - box.y,
        phase = p * 11;
      for (let y = 0; y < h; y++) {
        const row = y * w,
          shift = Math.round(sin((y + dyOff) * 0.35 + phase) * amp),
          x0 = Math.max(0, -shift),
          x1 = Math.min(w, w - shift);
        if (x1 <= x0) {
          out.set(from.subarray(row, row + w), row);
          continue;
        }
        if (x0 > 0) out.set(from.subarray(row, row + x0), row);
        for (let x = x0; x < x1; x++) {
          const o = row + x,
            i = o + shift,
            tv = to[i];
          out[o] = tv !== from[i] ? from[o] + (tv - from[o]) * k : from[o];
        }
        if (x1 < w) out.set(from.subarray(row + x1, row + w), row + x1);
      }
    },
};

/** Grows out of the starting point. */
const zoom: Transition = {
  duration: 450,
  prepare: ({ w, h, ox, oy }) => {
    const sxMap = new Int32Array(w);
    return (out, from, to, p) => {
      const k = settle(p),
        invK = 1 / Math.max(0.001, k),
        sxBase = ox + (0.5 - ox) * invK - 0.5,
        syBase = oy + (0.5 - oy) * invK - 0.5;
      let x0 = w,
        x1 = 0;
      for (let x = 0; x < w; x++) {
        const sx = Math.round(sxBase + x * invK);
        sxMap[x] = sx;
        if (sx >= 0 && sx < w) {
          if (x < x0) x0 = x;
          x1 = x + 1;
        }
      }
      if (x1 <= x0) {
        out.set(from);
        return;
      }
      for (let y = 0; y < h; y++) {
        const row = y * w,
          sy = Math.round(syBase + y * invK);
        if (sy < 0 || sy >= h) {
          out.set(from.subarray(row, row + w), row);
          continue;
        }
        const sRow = sy * w;
        if (x0 > 0) out.set(from.subarray(row, row + x0), row);
        for (let x = x0; x < x1; x++) {
          const o = row + x,
            i = sRow + sxMap[x],
            tv = to[i];
          out[o] = tv !== from[i] ? from[o] + (tv - from[o]) * k : from[o];
        }
        if (x1 < w) out.set(from.subarray(row + x1, row + w), row + x1);
      }
    };
  },
};

export const builtinTransitions: Record<
  'slide-left' | 'slide-right' | 'slide-up' | 'slide-down' | 'zoom' | 'wave',
  Transition
> = {
  'slide-left': slide(-1, 0),
  'slide-right': slide(1, 0),
  'slide-up': slide(0, -1),
  'slide-down': slide(0, 1),
  zoom,
  wave,
};
