import { mixes, type Mix } from '../../src/motion/index.ts';
import { hash } from '../ui/math.ts';

export interface Pointer {
  x: number;
  y: number;
  inside: boolean;
}
/** Fills `out`, `w` × `h`, with the light of a moment. */
export type Field = (out: Uint8Array, w: number, h: number, time: number, pointer: Pointer) => void;

const TAU = Math.PI * 2;
/** One turn of sine: a field asks for hundreds of thousands per frame. */
const SIN = Float32Array.from({ length: 4096 }, (_, i) => Math.sin((i / 4096) * TAU));
const sin = (v: number): number => SIN[(v * (4096 / TAU)) & 4095];

/** Follows a value with some weight. */
function eased(ms: number, start = 0): (goal: number, time: number) => number {
  let now = start,
    last = -1;
  return (goal, time) => {
    now += (goal - now) * (last < 0 ? 1 : 1 - Math.exp(-Math.max(0, time - last) / ms));
    last = time;
    return now;
  };
}

/** Light gathered at the bottom of a pool. */
function caustics(): Field {
  const near = eased(140);
  const line = Uint8Array.from({ length: 1024 }, (_, i) => 255 * Math.exp(-(((i / 1023) * 4.2) ** 1.25)));
  return (out, w, h, t, p) => {
    const pull = near(p.inside ? 1.6 : 0, t);
    for (let y = 0, o = 0; y < h; y++) {
      const a = sin(y * 0.1 - t * 0.0013) * 1.7,
        b = y * 0.21 + t * 0.001,
        dy = (y - p.y) ** 2;
      for (let x = 0; x < w; x++, o++) {
        const k = pull > 0.01 ? pull / (1 + ((x - p.x) ** 2 + dy) / 900) : 0;
        const v =
          sin(x * 0.19 + t * 0.0012 + a + k) +
          sin(b + sin(x * 0.085 + t * 0.0011) * 1.5 + k) +
          sin((x + y) * 0.14 - t * 0.0014 - k) +
          sin((x - y) * 0.12 + t * 0.0009);
        out[o] = line[((v < 0 ? -v : v) * 255) | 0];
      }
    }
  };
}

/** Drops of mercury. One of them is the pointer's. */
function mercury(): Field {
  const size = eased(200),
    px = eased(70),
    py = eased(70),
    X = new Float32Array(5),
    Y = new Float32Array(5),
    K = new Float32Array(5);
  return (out, w, h, t, p) => {
    const mass = Math.min(w, h) ** 2 * 0.028;
    for (let i = 0; i < 4; i++) {
      X[i] = w / 2 + sin(t * 0.0007 * (1 + i * 0.3) + i * 1.9) * w * 0.36;
      Y[i] = h / 2 + sin(t * 0.0009 * (1 + i * 0.22) + i * 2.6 + 1.57) * h * 0.34;
      K[i] = mass;
    }
    X[4] = px(p.x, t);
    Y[4] = py(p.y, t);
    K[4] = mass * size(p.inside ? 0.8 : 0, t);
    for (let y = 0, o = 0; y < h; y++)
      for (let x = 0; x < w; x++, o++) {
        let v = 0,
          gx = 0,
          gy = 0;
        for (let i = 0; i < 5; i++) {
          const dx = x - X[i],
            dy = y - Y[i],
            d = 1 / (dx * dx + dy * dy + 1),
            f = K[i] * d;
          v += f;
          gx += dx * f * d;
          gy += dy * f * d;
        }
        if (v < 0.85) {
          out[o] = 0;
          continue;
        }
        const rim = v >= 1.75 ? 1 : (v - 0.85) / 0.9,
          g = Math.sqrt(gx * gx + gy * gy) || 1,
          tilt = Math.sqrt(1 - rim * 0.98),
          lit = ((gx * -0.5 + gy * -0.6) / g) * tilt + Math.sqrt(1 - tilt * tilt) * 0.65;
        out[o] = lit <= 0 ? 14 : Math.min(255, 14 + lit * 190 + lit ** 14 * 400);
      }
  };
}

/** The pointer steers. */
function stars(): Field {
  let cx: ReturnType<typeof eased> | null = null,
    cy: ReturnType<typeof eased>;
  return (out, w, h, t, p) => {
    cx ??= eased(220, w / 2);
    cy ??= eased(220, h / 2);
    const x0 = cx(p.inside ? p.x : w / 2, t),
      y0 = cy(p.inside ? p.y : h / 2, t);
    out.fill(0);
    for (let i = 0, n = Math.round((w * h) / 24); i < n; i++) {
      const a = hash(i, 1) * TAU,
        r = (hash(i, 3) * 0.5 + 0.06) * w * 0.5,
        z = 1 - ((hash(i, 2) + t * 0.00022) % 1),
        x = Math.round(x0 + (sin(a + TAU / 4) * r) / z),
        y = Math.round(y0 + (sin(a) * r) / z);
      if (x >= 0 && y >= 0 && x < w && y < h) out[y * w + x] = Math.min(255, (1 - z) * 400);
    }
  };
}

/** Shallow water over a tiled floor: waves bend the tiles and gather the light. */
function water(): Field {
  let W = 0,
    H = 0,
    a = new Float32Array(0),
    b = a,
    beat = -1,
    at = -1,
    before = -1;
  const last = { x: 0, y: 0 };
  const poke = (x: number, y: number, r: number, force: number) => {
    for (let j = Math.max(1, Math.ceil(y - r)); j <= Math.min(H - 2, y + r); j++)
      for (let i = Math.max(1, Math.ceil(x - r)); i <= Math.min(W - 2, x + r); i++) {
        const d = ((i - x) ** 2 + (j - y) ** 2) / (r * r);
        if (d < 1) a[j * W + i] += force * (1 - d) ** 2;
      }
  };
  return (out, w, h, t, p) => {
    if (W !== w + 2 || H !== h + 2) {
      W = w + 2;
      H = h + 2;
      a = new Float32Array(W * H);
      b = new Float32Array(W * H);
    }
    const moved = Math.hypot(p.x - last.x, p.y - last.y);
    // while time stands still, for who wants less motion, a wave would never fade
    if (p.inside && moved > 0.5 && before >= 0 && t > before) poke(p.x, p.y, 4, -Math.min(1.6, 0.3 + moved * 0.1));
    last.x = p.x;
    last.y = p.y;
    before = t;
    if (Math.floor(t / 900) !== beat) {
      beat = Math.floor(t / 900);
      poke(hash(beat, 1) * w, hash(beat, 2) * h, 5, -4);
    }
    // sixty steps a second, dropping what cannot be caught up
    if (at < 0 || t - at > 100) at = t - 16;
    for (let n = 0; n < 2 && at + 16 <= t; n++, at += 16) {
      for (let y = 1; y <= h; y++)
        for (let x = 1, o = y * W + 1; x <= w; x++, o++)
          b[o] = ((a[o - 1] + a[o + 1] + a[o - W] + a[o + W]) * 0.5 - b[o]) * 0.988;
      [a, b] = [b, a];
    }
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0, o = (y + 1) * W + 1; x < w; x++, o++, i++) {
        const dx = a[o + 1] - a[o - 1],
          dy = a[o + W] - a[o - W],
          u = (x + dx * 5 + 1200) | 0,
          v = (y + dy * 5 + 1200) | 0,
          floor = u % 12 === 0 || v % 12 === 0 ? 112 : (((u / 12) | 0) + ((v / 12) | 0)) & 1 ? 44 : 16,
          focus = (a[o] * 4 - a[o - 1] - a[o + 1] - a[o - W] - a[o + W]) * 260,
          glint = -dx - dy * 1.4,
          light = floor + focus + (glint > 0 ? glint * 150 + glint * glint * 160 : glint * 60);
        out[i] = light > 255 ? 255 : light < 0 ? 0 : light;
      }
  };
}

export const fields = { water, caustics, mercury, stars };

export const effects: Record<string, Mix> = {
  wipe: (x, y, w, h, p) => ((x + y * 0.4) / (w + h * 0.4) < p ? 1 : 0),
  iris: (x, y, w, h, p) => (Math.hypot(x - w / 2, y - h / 2) < (p * Math.hypot(w, h)) / 2 ? 1 : 0),
  ink: (x, y, w, h, p) => {
    const edge = sin(x * 0.11 + sin(y * 0.07) * 2 + 40) * 9 + sin(y * 0.16 + sin(x * 0.05) * 3 + 40) * 7;
    return Math.hypot(x - w * 0.4, y - h / 2) + edge + 16 < p * (Math.hypot(w, h) * 0.65 + 32) ? 1 : 0;
  },
  fade: mixes.fade,
};
