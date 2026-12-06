import { hash, clamp01 } from '../../shared/math.ts';
import type { Region } from '../../shared/region.ts';
import { mix } from '../paint/ink.ts';
import type { Surface } from '../paint/surface.ts';

export interface Rounded {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}

export function cornerOut(x: number, y: number, b: Rounded): boolean {
  const dx = Math.max(b.r - x - 0.5, x + 0.5 - (b.w - b.r), 0),
    dy = Math.max(b.r - y - 0.5, y + 0.5 - (b.h - b.r), 0);
  return dx > 0 && dy > 0 && dx * dx + dy * dy > b.r * b.r;
}

/** A press wave. The centre is in CSS px from the element's box, so it travels with it. */
export interface Ripple {
  dx: number;
  dy: number;
  t: number;
}

export const RIPPLE_MS = 700;

/** One frame of an expanding ring, `p` going from 0 to 1. */
export function paintWave(
  s: Surface,
  area: Region,
  box: Region,
  round: Rounded,
  cx: number,
  cy: number,
  p: number,
  light: number,
): void {
  // from the whole box, not the visible part: clipping while scrolling must not change the speed
  const mx = Math.max(cx - box.x, box.x + box.w - cx),
    my = Math.max(cy - box.y, box.y + box.h - cy);
  const max = Math.min(90, Math.sqrt(mx * mx + my * my));
  // fast at first, then running out of energy
  const R = (1 - (1 - p) ** 1.8) * max * 1.12,
    band = 7,
    minR = Math.max(0, R - band),
    r2 = R * R,
    minR2 = minR * minR;
  const y0 = Math.max(area.y, Math.floor(cy - R)),
    y1 = Math.min(area.y + area.h, Math.ceil(cy + R + 1));
  const x0 = Math.max(area.x, Math.floor(cx - R)),
    x1 = Math.min(area.x + area.w, Math.ceil(cx + R + 1)),
    w = x1 - x0;
  if (w <= 0 || y1 <= y0) return;
  // the crest bends what is already drawn, so it has to read from an untouched copy
  if (copy.length < w * (y1 - y0)) copy = new Uint8Array(w * (y1 - y0));
  for (let y = y0; y < y1; y++) copy.set(s.buf.subarray(y * s.w + x0, y * s.w + x1), (y - y0) * w);
  const fadeP = s.alpha * (1 - p),
    push = 3.4 * fadeP;
  for (let y = y0; y < y1; y++) {
    const dy = y - cy,
      dy2 = dy * dy,
      row = y * s.w;
    for (let x = x0; x < x1; x++) {
      const dx = x - cx,
        d2 = dx * dx + dy2;
      if (d2 > r2 || d2 < minR2 || (round.r && cornerOut(x - round.x, y - round.y, round))) continue;
      const d = Math.sqrt(d2) || 1,
        k = (R - d) / band,
        crest = (1 - k) * (1 - k),
        lens = (push * 4 * k * (1 - k)) / d;
      const sx = Math.min(x1 - 1, Math.max(x0, Math.round(x - dx * lens))),
        sy = Math.min(y1 - 1, Math.max(y0, Math.round(y - dy * lens)));
      s.buf[row + x] = mix(copy[(sy - y0) * w + sx - x0], light, fadeP * crest * (0.35 + 0.3 * hash(x, y)));
    }
  }
}

let copy = new Uint8Array(0);

export const SPOT_MS = 180;

export const spotLevel = (s: { on: boolean; from: number; t: number }, now: number): number => {
  const p = clamp01((now - s.t) / SPOT_MS),
    e = p * (2 - p);
  return s.from + ((s.on ? 1 : 0) - s.from) * e;
};

const SPOT = 26;

/** Light under the pointer: dark paper lights up around it, lit paper darkens away from it. */
export function paintSpot(
  s: Surface,
  area: Region,
  round: Rounded,
  cx: number,
  cy: number,
  k: number,
  light: number,
): void {
  const inv = 1 / (SPOT * SPOT);
  for (let y = area.y; y < area.y + area.h; y++) {
    const dy = y - cy,
      row = y * s.w;
    for (let x = area.x; x < area.x + area.w; x++) {
      const dx = x - cx,
        u = 1 - (dx * dx + dy * dy) * inv,
        f = u > 0 ? u * u : 0;
      if (round.r && cornerOut(x - round.x, y - round.y, round)) continue;
      const b = s.buf[row + x];
      s.buf[row + x] = b > 150 ? b * (1 - 0.34 * k * (1 - f)) : b + (light - b) * 0.24 * k * f;
    }
  }
}
