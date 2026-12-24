/** Easing, transitions between two pictures and text that scrolls. */
import { BAYER } from '../color.ts';
import type { Surface, TextOptions } from '../surface.ts';

export type Easing = (t: number) => number;

const bounce: Easing = (t) => {
  const k = 7.5625,
    d = 2.75;
  if (t < 1 / d) return k * t * t;
  if (t < 2 / d) return k * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return k * (t -= 2.25 / d) * t + 0.9375;
  return k * (t -= 2.625 / d) * t + 0.984375;
};

export const ease = {
  linear: (t: number) => t,
  in: (t: number) => t * t * t,
  out: (t: number) => 1 - (1 - t) ** 3,
  inOut: (t: number) => t * t * (3 - 2 * t),
  /** Goes past the end and comes back. */
  back: (t: number) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2,
  bounce,
} satisfies Record<string, Easing>;

const unit = (t: number): number => Math.min(1, Math.max(0, t));

/** The value `progress` of the way from `from` to `to`; progress is kept within 0-1. */
export const tween = (from: number, to: number, progress: number, easing: Easing = ease.inOut): number =>
  from + (to - from) * easing(unit(progress));

export type Transition = 'fade' | 'dissolve' | 'wipe' | 'iris';

/** How much of the new picture shows at a pixel, 0-1, when the passage is `p` of the way. */
export type Mix = (x: number, y: number, w: number, h: number, p: number) => number;

export const mixes: Record<Transition, Mix> = {
  fade: (_x, _y, _w, _h, p) => p,
  dissolve: (x, y, _w, _h, p) => (BAYER[((y & 7) << 3) | (x & 7)] < p * 64 ? 1 : 0),
  wipe: (x, _y, w, _h, p) => (x < p * w ? 1 : 0),
  // squared distances: `Math.hypot` is slow for something done at every pixel
  iris: (x, y, w, h, p) =>
    p > 0 && (x + 0.5 - w / 2) ** 2 + (y + 0.5 - h / 2) ** 2 < (p * p * (w * w + h * h)) / 4 ? 1 : 0,
};

/**
 * Writes on `target` the passage from one picture to another, `progress` of the way. All three have
 * the same size.
 */
export function transition(
  target: Surface,
  from: Surface,
  to: Surface,
  progress: number,
  kind: Transition | Mix = 'fade',
): void {
  const { width: w, height: h, buffer } = target;
  if (from.width !== w || to.width !== w || from.height !== h || to.height !== h)
    throw new RangeError('Bowled: a transition needs three surfaces of the same size');
  const p = unit(progress),
    mix = typeof kind === 'function' ? kind : mixes[kind];
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      const k = mix(x, y, w, h, p);
      buffer[i] = from.buffer[i] + (to.buffer[i] - from.buffer[i]) * k + 0.5;
    }
}

/** Brings a picture out of black, `progress` of the way. It changes the picture: call it once per frame drawn. */
export function reveal(surface: Surface, progress: number, kind: Transition | Mix = 'iris'): void {
  const { width: w, height: h, buffer } = surface,
    p = unit(progress),
    mix = typeof kind === 'function' ? kind : mixes[kind];
  if (p === 1) return;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) buffer[i] = buffer[i] * mix(x, y, w, h, p) + 0.5;
}

export interface MarqueeOptions extends Omit<TextOptions, 'width' | 'align'> {
  /** Columns between one copy of the text and the next; 8 × the text size by default. */
  gap?: number;
}

/** A line of text that never ends, moved `offset` columns to the left. */
export function marquee(surface: Surface, text: string, y: number, offset: number, options: MarqueeOptions = {}): void {
  const { gap = 8 * (options.size ?? surface.getTextSize()), ...style } = options,
    period = surface.measureText(text, { size: style.size }).w + gap;
  if (period <= 0 || !Number.isFinite(offset)) return;
  // the columns on the surface, from its origin
  const left = -surface.getOriginX(),
    right = left + surface.width;
  for (let x = left - ((((left + offset) % period) + period) % period); x < right; x += period)
    surface.drawText(text, x, y, style);
}
