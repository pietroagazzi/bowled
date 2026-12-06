import { BAYER, luma } from './ink.ts';

export type Dither = 'none' | 'bayer' | 'floyd';

export interface ImageStyle {
  dither: Dither;
  /** Grey levels after dithering (2 = pure black and white). */
  levels: number;
  /** Chiaroscuro: 1 = as is, above deepens shadows and lifts lights, below flattens. */
  contrast: number;
  /** object-fit. */
  fit: string;
  /** object-position, 0-1. */
  px: number;
  py: number;
}

/** Straight copy: no dithering, no tone change. `fit` and position do not matter when source and target sizes match. */
export const PLAIN: ImageStyle = { dither: 'none', levels: 256, contrast: 1, fit: 'fill', px: 0.5, py: 0.5 };

// Dithering mixes light, so it should happen in linear space; a softer curve keeps shadow detail.
const GAMMA = 1.5;

let canvas: HTMLCanvasElement | undefined;
// live video is rasterized every frame: keep the halving steps instead of reallocating them
const halves: HTMLCanvasElement[] = [];
const curves = new Map<string, Float32Array>();

/** 2D scratch context of at least w×h, cleared. */
export function scratch(w: number, h: number): CanvasRenderingContext2D {
  canvas ??= document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  if (canvas.width < w || canvas.height < h) {
    canvas.width = Math.max(canvas.width, w);
    canvas.height = Math.max(canvas.height, h);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

/** Downsamples a drawable to OLED pixels. Throws a SecurityError on cross-origin sources without CORS. */
export function rasterize(
  src: CanvasImageSource,
  sw: number,
  sh: number,
  w: number,
  h: number,
  style: ImageStyle,
): Uint16Array {
  if (w < 1 || h < 1 || sw < 1 || sh < 1) return new Uint16Array(0);
  let dw = w,
    dh = h;
  if (style.fit !== 'fill') {
    const k = style.fit === 'cover' ? Math.max(w / sw, h / sh) : Math.min(w / sw, h / sh);
    dw = Math.max(1, Math.round(sw * k));
    dh = Math.max(1, Math.round(sh * k));
  }
  // a single drawImage aliases on big reductions: halve in steps first
  let cur = src,
    cw = sw,
    ch = sh;
  for (let n = 0; cw > dw * 3 && ch > dh * 3; n++) {
    const half = (halves[n] ??= document.createElement('canvas')),
      hc = half.getContext('2d')!;
    cw = Math.ceil(cw / 2);
    ch = Math.ceil(ch / 2);
    // resizing clears the canvas; at the same size, clear by hand
    if (half.width !== cw || half.height !== ch) Object.assign(half, { width: cw, height: ch });
    else hc.clearRect(0, 0, cw, ch);
    hc.drawImage(cur, 0, 0, cw, ch);
    cur = half;
  }
  const ctx = scratch(w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, w, h);
  ctx.clip();
  ctx.drawImage(cur, Math.round((w - dw) * style.px), Math.round((h - dh) * style.py), dw, dh);
  ctx.restore();
  try {
    return quantize(ctx.getImageData(0, 0, w, h).data, w, h, style);
  } catch (e) {
    canvas = undefined; // tainted for good: start over with a clean scratch
    throw e;
  }
}

/** Tone curve, then linear-ish light to dither in. */
function toneCurve(contrast: number, plain: boolean): Float32Array {
  const key = contrast + (plain ? 'p' : 'g');
  let curve = curves.get(key);
  if (!curve) {
    curve = Float32Array.from({ length: 256 }, (_, i) => {
      const x = i / 255,
        y = x < 0.5 ? 0.5 * (2 * x) ** contrast : 1 - 0.5 * (2 - 2 * x) ** contrast;
      return plain ? y * 255 : y ** GAMMA * 255;
    });
    if (curves.size > 64) curves.clear();
    curves.set(key, curve);
  }
  return curve;
}

/** RGBA bytes to dithered inks. */
export function quantize(
  d: Uint8ClampedArray,
  w: number,
  h: number,
  style: Pick<ImageStyle, 'dither' | 'levels' | 'contrast'>,
): Uint16Array {
  const n = w * h,
    out = new Uint16Array(n),
    { dither, contrast } = style,
    curve = toneCurve(contrast, dither === 'none');
  if (dither === 'none') {
    for (let p = 0, i = 0; p < n; p++, i += 4)
      out[p] = (d[i + 3] << 8) | ((curve[luma(d[i], d[i + 1], d[i + 2])] + 0.5) | 0);
    return out;
  }
  const L = Math.max(2, style.levels),
    maxIdx = L - 1,
    step = 255 / maxIdx,
    invStep = maxIdx / 255;
  const qLin = new Float32Array(L),
    qOut = new Uint8Array(L);
  for (let i = 0; i < L; i++) {
    const q = i * step;
    qLin[i] = q;
    qOut[i] = Math.round((q / 255) ** (1 / GAMMA) * 255);
  }
  if (dither === 'bayer') {
    const bias = Float32Array.from({ length: 64 }, (_, i) => ((BAYER[i] + 0.5) / 64 - 0.5) * step);
    for (let y = 0, p = 0, i = 0; y < h; y++) {
      const brow = (y & 7) << 3;
      for (let x = 0; x < w; x++, p++, i += 4) {
        const v = curve[luma(d[i], d[i + 1], d[i + 2])] + bias[brow | (x & 7)];
        let qi = Math.round(v * invStep);
        if (qi < 0) qi = 0;
        else if (qi > maxIdx) qi = maxIdx;
        out[p] = (d[i + 3] << 8) | qOut[qi];
      }
    }
    return out;
  }
  const row = w + 2,
    err = new Float32Array(row * 2);
  for (let y = 0, p = 0, i = 0; y < h; y++) {
    err.copyWithin(0, row);
    err.fill(0, row);
    for (let x = 0; x < w; x++, p++, i += 4) {
      const e = x + 1,
        v = curve[luma(d[i], d[i + 1], d[i + 2])] + err[e];
      let qi = Math.round(v * invStep);
      if (qi < 0) qi = 0;
      else if (qi > maxIdx) qi = maxIdx;
      const diff = v - qLin[qi];
      err[e + 1] += diff * 0.4375;
      err[row + e - 1] += diff * 0.1875;
      err[row + e] += diff * 0.3125;
      err[row + e + 1] += diff * 0.0625;
      out[p] = (d[i + 3] << 8) | qOut[qi];
    }
  }
  return out;
}
