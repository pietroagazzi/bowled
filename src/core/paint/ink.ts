/**
 * There is no colour in here. An ink is a light level (0-255) plus coverage, packed in
 * 16 bits as 0xAALL; the framebuffer stores light only, one byte per pixel.
 */
export type Ink = number;

const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

export const ink = (light: number, alpha = 255): Ink => (byte(alpha) << 8) | byte(light);

export const BLACK = ink(0);
export const WHITE = ink(255);
export const NONE = 0;

/** Rec. 709 luma of an sRGB triplet. */
export const luma = (r: number, g: number, b: number): number => (r * 54 + g * 183 + b * 19 + 128) >> 8;

const cache = new Map<string, Ink>();
let probe: CanvasRenderingContext2D | null | undefined;

/** Any CSS colour, as the light it gives off. `currentcolor` resolves to `current`. */
export function parseInk(css: string, current: Ink = WHITE): Ink {
  css = css.trim();
  if (!css || css === 'transparent' || css === 'none') return NONE;
  if (/^currentcolor$/i.test(css)) return current;
  const hit = cache.get(css);
  if (hit !== undefined) return hit;
  let c: Ink;
  const m = /^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(css);
  // unregistered custom properties (--bowled-bright, --bowled-off) keep the author's hex: no canvas needed
  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.exec(css)?.[1];
  if (m) c = ink(luma(+m[1], +m[2], +m[3]), m[4] === undefined ? 255 : Math.round(+m[4] * 255));
  else if (hex) {
    const n = hex.length < 6 ? 1 : 2,
      at = (i: number) => parseInt(hex.slice(i * n, i * n + n).repeat(3 - n), 16);
    c = ink(luma(at(0), at(1), at(2)), hex.length % 4 ? 255 : at(3));
  } else {
    probe ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', {
      willReadFrequently: true,
    });
    if (!probe) return current;
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = '#0000';
    probe.fillStyle = css;
    probe.fillRect(0, 0, 1, 1);
    const d = probe.getImageData(0, 0, 1, 1).data;
    c = ink(luma(d[0], d[1], d[2]), d[3]);
  }
  if (cache.size > 2000) cache.clear(); // transitions produce many one-off values
  cache.set(css, c);
  return c;
}

/** Scales coverage by `k` (0-1). */
export const fade = (c: Ink, k: number): Ink => (k >= 1 ? c : (c & 255) | (Math.round((c >> 8) * Math.max(0, k)) << 8));

/** Interpolates between two light levels. */
export const mix = (a: number, b: number, k: number): number => (k <= 0 ? a : k >= 1 ? b : (a + (b - a) * k + 0.5) | 0);

/** 8×8 ordered-dither thresholds, 0-63. */
export const BAYER = Uint8Array.from({ length: 64 }, (_, i) => {
  const y = i >> 3,
    x = (i & 7) ^ y;
  let v = 0;
  for (let k = 0; k < 3; k++) v = (v << 2) | (((x >> k) & 1) << 1) | ((y >> k) & 1);
  return v;
});
