import type { Effect } from '../plugin/transition.ts';
import { hash, sin } from '../shared/math.ts';

/** Distance from the starting point; the farthest corner is 1. */
function reach(x: number, y: number, w: number, h: number, ox: number, oy: number): number {
  const dx = x - ox,
    dy = y - oy,
    mx = Math.max(ox, w - ox),
    my = Math.max(oy, h - oy);
  return Math.sqrt((dx * dx + dy * dy) / (mx * mx + my * my));
}

const dissolve: Effect = (_x, _y, _w, _h, gx, gy) => hash(gx, gy);
dissolve.soft = 0.25;

const wipe: Effect = (x, _y, w) => x / w;

const diagonal: Effect = (x, y, w, h) => (x + y) / (w + h);

const iris: Effect = (x, y, w, h, _gx, _gy, ox, oy) => reach(x, y, w, h, ox, oy);

/** A blot soaking through paper. */
const ink: Effect = (x, y, w, h, gx, gy, ox, oy) =>
  reach(x, y, w, h, ox, oy) * 0.66 +
  0.17 * (1 + 0.6 * sin(gx * 0.21 + 2.2 * sin(gy * 0.13)) + 0.4 * sin(gy * 0.47 + 1.7 * sin(gx * 0.33))) * 0.9 +
  0.034 * hash(gx, gy);

const rain: Effect = (_x, y, _w, h, gx) => hash(gx, 7) * 0.5 + (y / h) * 0.5;

const glitch: Effect = (x, y, w, _h, _gx, gy) => hash(gy >> 1, 3) * 0.75 + (((x + y) % w) / w) * 0.25;

const fade: Effect = () => 0;
fade.soft = 1;

export const builtinEffects: Record<string, Effect> = { dissolve, wipe, diagonal, iris, ink, rain, glitch, fade };
