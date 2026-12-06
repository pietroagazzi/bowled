import { clamp01, hash } from '../../shared/math.ts';
import { keyOf, restore, snapshot, type Region } from '../../shared/region.ts';
import type { Ink } from '../paint/ink.ts';
import type { Surface } from '../paint/surface.ts';
import type { Effect, Transition, TransitionFrame } from '../../plugin/transition.ts';
import { effectOf } from '../../registry/effects.ts';
import { transitionRegistry } from '../../registry/transitions.ts';

/** For runs whose effect is never asked: held dark until they start, or mapped from outside. */
export const NO_EFFECT: Effect = () => 0;

export interface Run {
  /** Used instead of the effect when set. */
  transition?: Transition;
  /** The transition prepared for the region it runs on, with its buffers. */
  stage?: { key: string; frame: TransitionFrame; to: Uint8Array; out: Uint8Array };
  effect: Effect;
  soft: number;
  start: number;
  duration: number;
  reverse: boolean;
  /** Light of the sparks along the moving front. */
  spark: Ink;
  done?: () => void;
  /** Surface cell the effect starts from. */
  from?: [x: number, y: number];
  /** The effect, evaluated once over the region it runs on. */
  map?: { key: string; delay: Float32Array };
}

export function makeRun(
  name: string | Effect | Transition,
  start: number,
  duration: number | undefined,
  spark: Ink,
  reverse = false,
  done?: () => void,
): Run {
  // a name stands for a transition if one has it, otherwise for an effect
  const transition =
    typeof name === 'object' ? name : typeof name === 'string' ? transitionRegistry.get(name) : undefined;
  const effect =
    typeof name === 'function' ? name : transition || typeof name !== 'string' ? NO_EFFECT : effectOf(name);
  return {
    transition,
    effect,
    soft: effect.soft || 0.12,
    start,
    duration: duration ?? transition?.duration ?? 700,
    reverse,
    spark,
    done,
  };
}

/** Where a region sits: the whole element it is part of, and the lattice cell of the surface's corner. */
export interface Placement {
  box: Region;
  ox: number;
  oy: number;
}

/** Cross-fades region `r` from `before` to what is on the surface. Returns true when finished. */
export function applyRun(s: Surface, r: Region, before: Uint8Array, run: Run, now: number, place?: Placement): boolean {
  let p = clamp01((now - run.start) / run.duration);
  const finished = p >= 1;
  if (run.reverse) p = 1 - p;
  else if (finished) return true;
  if (p <= 0) {
    restore(s, r, before);
    return finished;
  }
  if (run.transition) {
    // at 1 the surface already shows the element, whatever the transition would compute
    if (p < 1 && r.w && r.h) stage(s, r, before, run, run.transition, p, place ?? { box: r, ox: 0, oy: 0 });
    return finished;
  }
  const soft = run.soft,
    invSoft = 1 / soft,
    head = p * (1 + soft * 2),
    { buf } = s;
  const spark = p < 1 ? (run.spark >> 8) / 255 : 0,
    light = run.spark & 255;
  const key = keyOf(r);
  if (run.map?.key !== key) {
    const delay = new Float32Array(r.w * r.h),
      [ox, oy] = run.from ? [run.from[0] - r.x, run.from[1] - r.y] : [r.w / 2, r.h / 2];
    for (let y = 0, o = 0; y < r.h; y++)
      for (let x = 0; x < r.w; x++, o++) delay[o] = run.effect(x, y, r.w, r.h, r.x + x, r.y + y, ox, oy);
    run.map = { key, delay };
  }
  const { delay } = run.map,
    hi = head,
    lo = head - 2 * soft,
    rx = r.x,
    ry = r.y,
    rw = r.w,
    rh = r.h,
    sw = s.w;
  for (let y = 0, o = 0; y < rh; y++) {
    let i = (ry + y) * sw + rx;
    const gy = ry + y;
    for (let x = 0; x < rw; x++, i++, o++) {
      const d = delay[o];
      if (d >= hi) buf[i] = before[o];
      else if (d > lo) {
        const v = (hi - d) * invSoft;
        let c = v < 1 ? (before[o] + (buf[i] - before[o]) * v + 0.5) | 0 : buf[i];
        // a sparse, short-lived trail of sparks behind the front
        if (spark) {
          const sk = (v < 1 ? v : 2 - v) * spark * (hash(rx + x, gy) > 0.6 ? 0.55 : 0.12);
          c = (c + (light - c) * sk + 0.5) | 0;
        }
        buf[i] = c;
      }
    }
  }
  return finished;
}

function stage(
  s: Surface,
  r: Region,
  before: Uint8Array,
  run: Run,
  transition: Transition,
  p: number,
  { box, ox, oy }: Placement,
): void {
  const key = `${keyOf(r)} ${keyOf(box)} ${ox},${oy}`;
  if (run.stage?.key !== key) {
    const [fx, fy] = run.from ?? [box.x + box.w / 2, box.y + box.h / 2];
    const frame = transition.prepare({
      x: r.x + ox,
      y: r.y + oy,
      w: r.w,
      h: r.h,
      box: { x: box.x + ox, y: box.y + oy, w: box.w, h: box.h },
      ox: fx - r.x,
      oy: fy - r.y,
      spark: run.spark,
    });
    run.stage = { key, frame, to: new Uint8Array(r.w * r.h), out: new Uint8Array(r.w * r.h) };
  }
  const { frame, to, out } = run.stage;
  snapshot(s, r, to);
  frame(out, before, to, p);
  restore(s, r, out);
}
