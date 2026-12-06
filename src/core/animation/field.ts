import type { Region } from '../../shared/region.ts';
import { PRESS_MS, type Pull } from '../pointer.ts';
import type { Field } from '../../plugin/field.ts';
import { eased, type ProgramFactory } from '../../plugin/program.ts';

/** Adds the bump under the pointer and the rings of recent presses. Returns whether anything was written. */
export function disturb(
  bend: Float32Array,
  w: number,
  h: number,
  gx: number,
  gy: number,
  pull: Pull,
  t: number,
): boolean {
  let hit = false;
  const ring = (cx: number, cy: number, reach: number, at: (d: number) => number) => {
    const x0 = Math.max(0, Math.floor(cx - gx - reach)),
      x1 = Math.min(w, Math.ceil(cx - gx + reach));
    const y0 = Math.max(0, Math.floor(cy - gy - reach)),
      y1 = Math.min(h, Math.ceil(cy - gy + reach)),
      r2 = reach * reach;
    for (let y = y0; y < y1; y++)
      for (let x = x0, dy = y + gy - cy; x < x1; x++) {
        const dx = x + gx - cx,
          d2 = dx * dx + dy * dy;
        if (d2 < r2) bend[y * w + x] += at(d2);
      }
    hit ||= x1 > x0 && y1 > y0;
  };
  const force = pull.near * 0.5 + pull.down * 0.5;
  if (force > 0.01) {
    const R = 30 + 10 * pull.down,
      inv = 1 / (R * R);
    ring(pull.x, pull.y, R, (d2) => force * (1 - d2 * inv) ** 2);
  }
  for (const p of pull.presses) {
    const age = t - p.t;
    if (age < 0 || age > PRESS_MS) continue;
    const r = age * 0.075,
      band = 9,
      k = 0.9 * (1 - age / PRESS_MS) ** 2;
    ring(p.x, p.y, r + band, (d2) => {
      const u = (Math.sqrt(d2) - r) / band;
      return u > -1 ? k * (1 - u * u) ** 2 : 0;
    });
  }
  return hit;
}

let out = new Uint8Array(0),
  bend = new Float32Array(0),
  dirty = false;
const NO_BOX: Region = { x: 0, y: 0, w: 0, h: 0 };

/** Evaluates a field on a block. The result is shared: use it before the next call. */
export function evaluate(
  field: Field,
  w: number,
  h: number,
  gx: number,
  gy: number,
  t: number,
  pull: Pull | null,
  box: Region = NO_BOX,
): Uint8Array {
  const n = w * h;
  if (out.length < n) {
    out = new Uint8Array(n);
    bend = new Float32Array(n);
    dirty = false;
  }
  if (dirty) bend.fill(0);
  dirty = !!pull && disturb(bend, w, h, gx, gy, pull, t);
  field(out, w, h, gx, gy, { t, bend, box });
  return out;
}

/** Shows a field as a picture that answers to the pointer. */
export const fromField =
  (field: Field): ProgramFactory =>
  (w, h) => {
    const box = { x: 0, y: 0, w, h },
      near = eased(160),
      down = eased(110),
      px = eased(45),
      py = eased(45);
    let presses: { x: number; y: number; t: number }[] = [],
      held = false;
    return (s, t, _ink, p) => {
      if (p.held && !held) presses = [...presses.slice(-3), { x: p.x, y: p.y, t }];
      held = p.held;
      const pull = {
        near: near(p.inside ? 1 : 0, t),
        down: down(p.held ? 1 : 0, t),
        x: px(p.x, t),
        y: py(p.y, t),
        presses,
      };
      s.blit(0, 0, w, h, evaluate(field, w, h, 0, 0, t, s.still ? null : pull, box));
    };
  };
