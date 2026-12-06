import { TAU, sin, SIN, hash } from '../shared/math.ts';
import type { Field } from '../plugin/field.ts';

const M = 4095,
  P = 4096 / TAU;
const table = (fn: (k: number) => number): Uint8Array =>
  Uint8Array.from({ length: 4096 }, (_, i) => Math.min(255, Math.max(0, fn(i / 4096) * 255)));

// phases of rows and columns, reused between frames
const pool: Int32Array[] = [];
const ints = (slot: number, n: number): Int32Array =>
  pool[slot]?.length >= n ? pool[slot] : (pool[slot] = new Int32Array(n + 64));
const floatPool: Float32Array[] = [];
const floats = (slot: number, n: number): Float32Array =>
  floatPool[slot]?.length >= n ? floatPool[slot] : (floatPool[slot] = new Float32Array(n + 64));

/** Folds of light with deep shadow in between, by phase. */
const FOLD = table((k) => (0.5 + 0.5 * Math.sin(k * TAU)) ** 2.4);

const plasma: Field = (out, w, h, gx, gy, { t, bend }) => {
  const A = ints(0, w),
    B = ints(1, w),
    D = ints(2, w + h),
    shift = t * 0.45;
  for (let x = 0; x < w; x++) {
    const X = gx + x;
    A[x] = (X * 0.062 + t * 0.0009) * P;
    B[x] = sin(X * 0.041 - t * 0.0006) * 850;
  }
  for (let i = 0; i < w + h; i++) D[i] = ((gx + gy + i) * 0.047 + t * 0.0007) * P;
  for (let y = 0, o = 0; y < h; y++) {
    const Y = gy + y,
      a = (sin(Y * 0.053 + t * 0.0008) * 900) | 0,
      b = ((Y * 0.079 - t * 0.001) * P) | 0;
    for (let x = 0; x < w; x++, o++) {
      const v = SIN[(A[x] + a) & M] + SIN[(b + B[x]) & M] + SIN[D[x + y] & M];
      out[o] = FOLD[(v * 1350 + bend[o] * 2600 + shift) & M];
    }
  }
};

/** A filament where four waves cancel out, by distance from zero (0-4). */
const RIDGE = table((k) => Math.exp(-((k * 13) ** 2)) + 0.3 * Math.exp(-k * 9));

/** Sunlight on the bottom of a pool. */
const caustics: Field = (out, w, h, gx, gy, { t, bend }) => {
  const A = ints(0, w),
    B = ints(1, w),
    D = ints(2, w + h),
    E = ints(3, w + h);
  for (let x = 0; x < w; x++) {
    const X = gx + x;
    A[x] = (X * 0.19 + t * 0.0012) * P;
    B[x] = sin(X * 0.085 + t * 0.0011) * 1000;
  }
  for (let i = 0; i < w + h; i++) {
    D[i] = ((gx + gy + i) * 0.14 - t * 0.0014) * P;
    E[i] = ((gx - gy + i - h) * 0.12 + t * 0.0009) * P;
  }
  for (let y = 0, o = 0; y < h; y++) {
    const Y = gy + y,
      a = (sin(Y * 0.1 - t * 0.0013) * 1100) | 0,
      b = ((Y * 0.21 + t * 0.001) * P) | 0;
    for (let x = 0; x < w; x++, o++) {
      const k = (bend[o] * 1500) | 0;
      const v = SIN[(A[x] + a + k) & M] + SIN[(b + B[x] + k) & M] + SIN[(D[x + y] - k) & M] + SIN[E[x - y + h] & M];
      out[o] = RIDGE[((v < 0 ? -v : v) * 1023) | 0];
    }
  }
};

/** A drifting relief map: lines stay one dot wide whatever the slope. */
const contour: Field = (out, w, h, gx, gy, { t, bend }) => {
  const A = ints(0, w + 1),
    B = ints(1, w + 1),
    D = ints(2, w + h + 2);
  for (let x = 0; x <= w; x++) {
    const X = gx + x;
    A[x] = (X * 0.047 + t * 0.0005) * P;
    B[x] = sin(X * 0.036 - t * 0.0004) * 900;
  }
  for (let i = 0; i < w + h + 2; i++) D[i] = ((gx + gy + i) * 0.033 - t * 0.0006) * P;
  let now = floats(0, w + 1),
    next = floats(1, w + 1);
  const row = (to: Float32Array, y: number) => {
    const Y = gy + y,
      a = (sin(Y * 0.043 + t * 0.0005) * 900) | 0,
      b = ((Y * 0.058 + t * 0.0004) * P) | 0,
      o = Math.min(y, h - 1) * w;
    for (let x = 0; x <= w; x++)
      to[x] =
        (SIN[(A[x] + a) & M] + SIN[(b + B[x]) & M] + SIN[D[x + y] & M]) * 2 + bend[o + (x < w ? x : w - 1)] * 4 + 40;
  };
  row(now, 0);
  for (let y = 0, o = 0; y < h; y++) {
    row(next, y + 1);
    for (let x = 0; x < w; x++, o++) {
      const v = now[x],
        n = (v + 0.5) | 0,
        dx = now[x + 1] - v,
        dy = next[x] - v;
      const slope = (dx < 0 ? -dx : dx) + (dy < 0 ? -dy : dy) + 0.004,
        d = (v < n ? n - v : v - n) / slope;
      // on a summit the line would spread into a blot
      out[o] =
        d < 1
          ? (1 - d * d) * ((n & 3) === 0 ? 255 : 120) * (slope < 0.05 ? slope * 20 : 1)
          : v > 36
            ? (v - 36) * 2.4
            : 0;
    }
    const done = now;
    now = next;
    next = done;
  }
};

/** A gently moving liquid surface. */
const tide: Field = (out, w, h, gx, gy, { t, bend, box }) => {
  const full = 0.5 + 0.12 * sin(t * 0.0011),
    still = Math.min(1, full * 12, (1 - full) * 12);
  const A = floats(0, w),
    base = box.y + box.h * (1 - full) - gy;
  const line = Math.max(0, Math.min(h - 1, Math.round(base))) * w;
  for (let x = 0; x < w; x++) {
    const X = gx + x;
    A[x] = base + (1.6 * sin(X * 0.11 + t * 0.0031) + 1.1 * sin(X * 0.19 - t * 0.0023)) * still - bend[line + x] * 7;
  }
  for (let y = 0, o = 0; y < h; y++) {
    const Y = gy + y,
      a = ((Y * 0.16 - t * 0.0012) * P) | 0,
      a14 = a * 1.4,
      aShift = a * 0.0011 - t * 0.0011;
    for (let x = 0; x < w; x++, o++) {
      const d = y - A[x];
      if (d < -1) out[o] = 0;
      else if (d < 1) out[o] = 255 * (1 - Math.abs(d) * 0.55);
      else
        out[o] =
          24 +
          90 / (1 + d * 0.2) +
          (FOLD[(a14 + sin((gx + x) * 0.07 + aShift) * 1500 + (gx + x) * 48) & M] * 0.34) / (1 + d * 0.015);
    }
  }
};

// 64×64 tiles of noise: hashing every pixel of every frame would cost more than drawing it
const TILE = 63;
const tile = (seed: number): Float32Array =>
  Float32Array.from({ length: 4096 }, (_, i) => hash((i & TILE) + seed, (i >> 6) + seed * 3));
let noiseA: Float32Array | undefined, noiseB: Float32Array | undefined;

const twinkle: Field = (out, w, h, gx, gy, { t, bend }) => {
  const A = (noiseA ??= tile(1)),
    B = (noiseB ??= tile(9));
  for (let y = 0, o = 0; y < h; y++)
    for (let x = 0, r = ((gy + y) & TILE) << 6; x < w; x++, o++) {
      const i = r | ((gx + x) & TILE),
        b = bend[o] > 0 ? bend[o] : 0;
      const v = SIN[((t * (0.002 + A[i] * 0.004) + B[i] * TAU) * P) & M] + b * 0.8 - 0.4;
      out[o] = v <= 0 ? 0 : Math.min(255, v * 425 * (A[(i + 977) & M] > 0.5 ? 1 : 0.25));
    }
};

/** A halftone breathing along the diagonal. */
const pulse: Field = (out, w, h, gx, gy, { t, bend }) => {
  for (let y = 0, o = 0; y < h; y++) {
    const Y = gy + y,
      cy = Math.floor(Y / 6),
      dy = Y - cy * 6 - 2.5;
    for (let x = 0; x < w; x++, o++) {
      const X = gx + x,
        cx = Math.floor(X / 6),
        dx = X - cx * 6 - 2.5;
      const r = 1.6 + 1.5 * sin((cx + cy) * 0.42 - t * 0.0032) + bend[o] * 2.2 - Math.sqrt(dx * dx + dy * dy) + 0.5;
      out[o] = r <= 0 ? 0 : r >= 1 ? 235 : r * 235;
    }
  }
};

export const builtinFields: Record<string, Field> = { plasma, caustics, contour, tide, twinkle, pulse };
