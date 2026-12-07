import type { PointerInfo } from '../../plugin/paint.ts';
import type { ProgramFactory } from '../../plugin/program.ts';
import { hash } from '../../shared/math.ts';

/** Programs that simulate something: each keeps its own state and advances in fixed steps. */

/** Calls `at` for every cell of a round brush inside w×h, with a weight falling from 1 at the centre to 0 at the rim. */
function brush(
  x: number,
  y: number,
  r: number,
  w: number,
  h: number,
  at: (X: number, Y: number, k: number) => void,
): void {
  const n = Math.ceil(r);
  for (let j = -n; j <= n; j++)
    for (let i = -n; i <= n; i++) {
      const X = Math.round(x) + i,
        Y = Math.round(y) + j,
        d = (i * i + j * j) / (r * r);
      if (d < 1 && X >= 0 && Y >= 0 && X < w && Y < h) at(X, Y, (1 - d) ** 2);
    }
}

/** Runs `step` at a fixed rate, dropping what cannot be caught up. */
function stepper(hz: number, most: number, step: (t: number) => void): (t: number) => void {
  const size = 1000 / hz;
  let at = -1;
  return (t) => {
    if (at < 0 || t - at > size * most * 2) at = t - size;
    for (let n = 0; n < most && at + size <= t; n++) step((at += size));
  };
}

/** Remembers the pointer between steps, so that a fast stroke leaves no gaps. */
class Stroke {
  private px = 0;
  private py = 0;
  private on = false;

  /** Calls `dab` along the path covered since the last call, about one cell apart. */
  draw(p: PointerInfo, active: boolean, dab: (x: number, y: number, dx: number, dy: number) => void): void {
    if (!active) {
      this.on = false;
      return;
    }
    if (!this.on) [this.px, this.py, this.on] = [p.x, p.y, true];
    const dx = p.x - this.px,
      dy = p.y - this.py,
      n = Math.min(64, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy), 1)));
    for (let i = 1; i <= n; i++) dab(this.px + (dx * i) / n, this.py + (dy * i) / n, dx / n, dy / n);
    this.px = p.x;
    this.py = p.y;
  }
}

const INK_LUT = Uint8Array.from({ length: 512 }, (_, i) => {
  const k = (i * 1.2) / 511;
  return 255 * (1 - Math.exp(-k * k * 2.6));
});

type Pour = (x: number, y: number, r: number, amount: number, fx: number, fy: number) => void;

interface Flow {
  /** What keeps the fluid alive when nobody touches it, once per step. */
  feed(t: number, w: number, h: number, pour: Pour): void;
  /** Upward pull of the ink on the velocity, per step. */
  lift: number;
  /** Ink left after a step. */
  keep: number;
}

/** Ink carried by an incompressible fluid: stir it, press to pour more. */
const flow =
  ({ feed, lift, keep }: Flow): ProgramFactory =>
  (w, h) => {
    // velocity lives on a grid twice as coarse as the ink: it is smooth, and the pressure solve is the costly part.
    // A ring of ghost cells around it holds the walls; rounding up keeps odd sizes off that ring.
    const W = ((w + 1) >> 1) + 2,
      H = ((h + 1) >> 1) + 2,
      N = W * H,
      stroke = new Stroke(),
      out = new Uint8Array(w * h);
    let u = new Float32Array(N),
      v = new Float32Array(N),
      u0 = new Float32Array(N),
      v0 = new Float32Array(N);
    let ink = new Float32Array(w * h),
      ink0 = new Float32Array(w * h);
    const p = new Float32Array(N),
      div = new Float32Array(N),
      curl = new Float32Array(N);
    const sample = (f: Float32Array, stride: number, x: number, y: number, mx: number, my: number): number => {
      x = x < 0 ? 0 : x > mx ? mx : x;
      y = y < 0 ? 0 : y > my ? my : y;
      const X = x | 0,
        Y = y | 0,
        fx = x - X,
        fy = y - Y,
        o = Y * stride + X,
        r = X < mx ? 1 : 0,
        d = Y < my ? stride : 0;
      const top = f[o] + (f[o + r] - f[o]) * fx,
        low = f[o + d] + (f[o + d + r] - f[o + d]) * fx;
      return top + (low - top) * fy;
    };
    const pour: Pour = (x, y, r, amount, fx, fy) =>
      brush(x, y, r, w, h, (X, Y, k) => {
        const o = ((Y >> 1) + 1) * W + (X >> 1) + 1;
        ink[Y * w + X] = Math.min(1.7, ink[Y * w + X] + amount * k);
        u[o] += fx * k;
        v[o] += fy * k;
      });
    /**
     * Fills the ghost ring. `nx`, `ny`: sign of the copy across vertical and horizontal walls.
     * Velocity flips its normal part, so nothing crosses a wall; pressure is copied, so it pushes along it.
     */
    const edges = (f: Float32Array, nx: number, ny: number) => {
      for (let y = 1; y < H - 1; y++) {
        f[y * W] = nx * f[y * W + 1];
        f[y * W + W - 1] = nx * f[y * W + W - 2];
      }
      for (let x = 1; x < W - 1; x++) {
        f[x] = ny * f[W + x];
        f[N - W + x] = ny * f[N - 2 * W + x];
      }
      f[0] = (f[1] + f[W]) * 0.5;
      f[W - 1] = (f[W - 2] + f[2 * W - 1]) * 0.5;
      f[N - W] = (f[N - 2 * W] + f[N - W + 1]) * 0.5;
      f[N - 1] = (f[N - W - 1] + f[N - 2]) * 0.5;
    };
    const walls = () => {
      edges(u, -1, 1);
      edges(v, 1, -1);
    };
    // the walls sit half a cell outside the outermost interior cells
    const lo = 0.5,
      hx = W - 1.5,
      hy = H - 1.5;
    const run = stepper(60, 2, (t) => {
      feed(t, w, h, pour);
      if (lift)
        for (let y = 1; y < H - 1; y++)
          for (let x = 1, o = y * W + 1; x < W - 1; x++, o++) v[o] -= lift * ink[(y - 1) * 2 * w + (x - 1) * 2];
      walls();
      // curl, and a nudge towards it: coarse grids smear the small eddies
      for (let y = 1; y < H - 1; y++)
        for (let x = 1, o = y * W + 1; x < W - 1; x++, o++) curl[o] = v[o + 1] - v[o - 1] - u[o + W] + u[o - W];
      for (let y = 2; y < H - 2; y++)
        for (let x = 2, o = y * W + 2; x < W - 2; x++, o++) {
          const gx = Math.abs(curl[o + 1]) - Math.abs(curl[o - 1]),
            gy = Math.abs(curl[o + W]) - Math.abs(curl[o - W]),
            k = (0.055 * curl[o]) / (Math.abs(gx) + Math.abs(gy) + 1e-4);
          u[o] += gy * k;
          v[o] -= gx * k;
        }
      walls();
      for (let y = 1; y < H - 1; y++)
        for (let x = 1, o = y * W + 1; x < W - 1; x++, o++) {
          let X = x - u[o],
            Y = y - v[o];
          X = X < lo ? lo : X > hx ? hx : X;
          Y = Y < lo ? lo : Y > hy ? hy : Y;
          u0[o] = sample(u, W, X, Y, W - 1, H - 1) * 0.997;
          v0[o] = sample(v, W, X, Y, W - 1, H - 1) * 0.997;
        }
      [u, u0, v, v0] = [u0, u, v0, v];
      walls();
      for (let y = 1; y < H - 1; y++)
        for (let x = 1, o = y * W + 1; x < W - 1; x++, o++) div[o] = (u[o + 1] - u[o - 1] + v[o + W] - v[o - W]) * 0.5;
      // the last pressure is a good first guess, so a few over-relaxed sweeps are enough
      const relax = (o: number) => {
        p[o] += ((p[o - 1] + p[o + 1] + p[o - W] + p[o + W] - div[o]) * 0.25 - p[o]) * 1.5;
      };
      for (let n = 0; n < 8; n++) {
        edges(p, 1, 1);
        // Each cell waits for the one before it, so a single row is a chain of dependent sums. Two rows
        // go together instead, the lower one a cell behind: it sees the new value above it and the upper
        // one still sees the old value below, exactly as row after row, while the two chains overlap.
        let y = 1;
        for (; y + 1 < H - 1; y += 2) {
          const top = y * W,
            low = top + W;
          relax(top + 1);
          for (let x = 2; x < W - 1; x++) {
            relax(top + x);
            relax(low + x - 1);
          }
          relax(low + W - 2);
        }
        for (; y < H - 1; y++) for (let x = 1; x < W - 1; x++) relax(y * W + x);
      }
      edges(p, 1, 1);
      for (let y = 1; y < H - 1; y++)
        for (let x = 1, o = y * W + 1; x < W - 1; x++, o++) {
          u[o] -= (p[o + 1] - p[o - 1]) * 0.5;
          v[o] -= (p[o + W] - p[o - W]) * 0.5;
        }
      walls();
      // Ink pixel x is centred at x / 2 + 0.75 on the velocity grid, so both walls are the same distance
      // away. That point is always inside the grid and falls a quarter or three quarters of the way
      // between two velocity cells: the same interpolation as `sample`, without its clamping.
      for (let y = 0, i = 0; y < h; y++) {
        const fy = y & 1 ? 0.25 : 0.75,
          row = ((y + 1) >> 1) * W;
        for (let x = 0; x < w; x++, i++) {
          const fx = x & 1 ? 0.25 : 0.75,
            o = row + ((x + 1) >> 1),
            d = o + W;
          let top = u[o] + (u[o + 1] - u[o]) * fx,
            low = u[d] + (u[d + 1] - u[d]) * fx;
          const ux = (top + (low - top) * fy) * 2;
          top = v[o] + (v[o + 1] - v[o]) * fx;
          low = v[d] + (v[d + 1] - v[d]) * fx;
          const vy = (top + (low - top) * fy) * 2;
          ink0[i] = sample(ink, w, x - ux, y - vy, w - 1, h - 1) * keep;
        }
      }
      [ink, ink0] = [ink0, ink];
    });
    const lutScale = 511 / 1.2;
    return (s, t, _ink, pt) => {
      const cap = (n: number) => Math.max(-0.9, Math.min(0.9, n));
      stroke.draw(pt, pt.inside, (x, y, dx, dy) =>
        pour(x, y, pt.held ? 7 : 5, pt.held ? 0.35 : 0.1, cap(dx * 0.3), cap(dy * 0.3)),
      );
      run(t);
      for (let i = 0; i < out.length; i++) {
        const k = ink[i];
        out[i] = k <= 0 ? 0 : k >= 1.2 ? 255 : INK_LUT[(k * lutScale) | 0];
      }
      s.blit(0, 0, w, h, out);
    };
  };

/** Two wandering jets of ink. */
export const fluid = flow({
  lift: 0,
  keep: 0.9975,
  feed(t, w, h, pour) {
    for (let k = 0; k < 2; k++) {
      const a = t * (k ? -0.00043 : 0.00037) + k * 2.4,
        x = w * (0.5 + 0.34 * Math.cos(a)),
        y = h * (0.5 + 0.3 * Math.sin(a * 1.3 + k)),
        b = a * 2.9 + 1.5 * Math.sin(t * 0.0011 + k);
      pour(x, y, 4, 0.42, Math.cos(b) * 0.34, Math.sin(b) * 0.34);
    }
  },
});

/** A plume rising from below, curling as it thins out. */
export const smoke = flow({
  lift: 0.006,
  keep: 0.996,
  feed(t, w, h, pour) {
    const r = Math.max(3, w * 0.05),
      x = w * (0.5 + 0.08 * Math.sin(t * 0.0006)),
      sway = 0.22 * Math.sin(t * 0.0031) + 0.14 * Math.sin(t * 0.0073);
    pour(x, h - 1 - r, r, 0.2, sway, -0.4);
  },
});

/** Shallow water over a tiled floor: waves bend the tiles and gather the light. */
export const water: ProgramFactory = (w, h) => {
  const W = w + 2,
    H = h + 2,
    out = new Uint8Array(w * h),
    stroke = new Stroke();
  let a = new Float32Array(W * H),
    b = new Float32Array(W * H),
    drop = 0;
  const poke = (x: number, y: number, r: number, force: number) =>
    brush(x, y, r, w, h, (X, Y, k) => {
      a[(Y + 1) * W + X + 1] += force * k;
    });
  const run = stepper(60, 3, (t) => {
    const beat = Math.floor(t / 1300);
    if (beat !== drop) {
      drop = beat;
      poke(hash(beat, 1) * w, hash(beat, 2) * h, 4, -3.2);
    }
    for (let y = 1; y <= h; y++)
      for (let x = 1, o = y * W + 1; x <= w; x++, o++) {
        const v = (a[o - 1] + a[o + 1] + a[o - W] + a[o + W]) * 0.5 - b[o];
        b[o] = v * 0.988;
      }
    [a, b] = [b, a];
  });
  return (s, t, _ink, p) => {
    stroke.draw(p, p.inside, (x, y, dx, dy) =>
      poke(x, y, p.held ? 5 : 2.6, (p.held ? -0.5 : -0.12) - Math.min(0.5, (Math.abs(dx) + Math.abs(dy)) * 0.14)),
    );
    run(t);
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0, o = (y + 1) * W + 1; x < w; x++, o++, i++) {
        const dx = a[o + 1] - a[o - 1],
          dy = a[o + W] - a[o - W];
        const u = (x + dx * 5 + 1200) | 0,
          v = (y + dy * 5 + 1200) | 0;
        const floor = u % 12 === 0 || v % 12 === 0 ? 112 : (((u / 12) | 0) + ((v / 12) | 0)) & 1 ? 44 : 16;
        const focus = (a[o] * 4 - a[o - 1] - a[o + 1] - a[o - W] - a[o + W]) * 260,
          glint = -dx - dy * 1.4;
        const l = floor + focus + (glint > 0 ? glint * 150 + glint * glint * 160 : glint * 60);
        out[i] = l > 255 ? 255 : l < 0 ? 0 : l;
      }
    s.blit(0, 0, w, h, out);
  };
};

export const life: ProgramFactory = (w, h) => {
  let a = new Uint8Array(w * h),
    b = new Uint8Array(w * h),
    last = -1,
    age = 0;
  const seed = () => {
    for (let i = 0; i < a.length; i++) a[i] = Math.random() < 0.28 ? 1 : 0;
    age = 0;
  };
  seed();
  const trail = new Uint8Array(w * h);
  return (s, t, _tone, p) => {
    // the pointer sows
    if (p.inside && (p.held || Math.abs(p.vx) + Math.abs(p.vy) > 0.004))
      for (let j = -2; j <= 2; j++)
        for (let i = -2; i <= 2; i++) {
          const x = Math.round(p.x) + i,
            y = Math.round(p.y) + j;
          if (x >= 0 && y >= 0 && x < w && y < h && Math.random() < (p.held ? 0.5 : 0.16)) a[y * w + x] = 1;
        }
    const step = Math.floor(t / 110);
    if (step !== last) {
      last = step;
      let alive = 0;
      for (let y = 0; y < h; y++) {
        const m = y * w,
          u = (y ? m : h * w) - w,
          d = y < h - 1 ? m + w : 0;
        for (let x = 0; x < w; x++) {
          const l = x ? x - 1 : w - 1,
            r = x < w - 1 ? x + 1 : 0;
          const n = a[u + l] + a[u + x] + a[u + r] + a[m + l] + a[m + r] + a[d + l] + a[d + x] + a[d + r];
          alive += b[m + x] = n === 3 || (n === 2 && a[m + x]) ? 1 : 0;
        }
      }
      [a, b] = [b, a];
      if (++age > 400 || alive < 8) seed();
    }
    // what dies cools down instead of vanishing
    for (let i = 0; i < trail.length; i++) trail[i] = a[i] ? (b[i] ? 235 : 255) : trail[i] * 0.86;
    s.blit(0, 0, w, h, trail);
  };
};
