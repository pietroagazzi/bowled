/**
 * There is no hue in here. A colour is a light level (0-255) plus opacity, packed in 16 bits
 * as 0xAALL; the framebuffer stores light only, one byte per pixel.
 */
export type Color = number;

const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v)));

export const gray = (light: number, alpha = 255): Color => (byte(alpha) << 8) | byte(light);

export const BLACK: Color = gray(0);
export const WHITE: Color = gray(255);
/** Flips the light already there, like XOR on a one-bit panel. */
export const INVERSE: Color = -1;

/** Rec. 709 luma of an sRGB triplet. */
export const luma = (r: number, g: number, b: number): number => (r * 54 + g * 183 + b * 19 + 128) >> 8;

/** 8×8 ordered-dither thresholds, 0-63. */
export const BAYER = Uint8Array.from({ length: 64 }, (_, i) => {
  const y = i >> 3,
    x = (i & 7) ^ y;
  let v = 0;
  for (let k = 0; k < 3; k++) v = (v << 2) | (((x >> k) & 1) << 1) | ((y >> k) & 1);
  return v;
});
