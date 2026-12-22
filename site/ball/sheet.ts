import type { Surface } from '../../src/index.ts';

/** Cells between two points of the sheet. */
const GRID = 2;
/** Speed of a wave, in cells per second. A ball thrown faster than this leaves a wake behind it, as a boat does. */
const WAVE = 250;
/** How hard the sheet pulls itself flat. With the wave speed, it sets how far around the ball it bends. */
const PULL = 300;
const DAMP = 4.5;
const STEP = 1 / 240;
/** Cells a pixel moves on a slope of 45 degrees. */
const BEND = 11;

/**
 * The screen as an elastic sheet: a weight presses it down, a shock travels through it. It stores how
 * deep every point is, and bends whatever light was painted on it.
 */
export class Sheet {
  private w = 0;
  private h = 0;
  private z = new Float32Array(0);
  private v = new Float32Array(0);
  private flat = new Uint8Array(0);
  private left = 0;
  private moving = false;
  private bent = false;

  /** Follows the size of the panel. */
  fit(w: number, h: number): void {
    const gw = Math.ceil(w / GRID) + 2,
      gh = Math.ceil(h / GRID) + 3;
    // two panel sizes can share one grid
    if (this.flat.length !== w * h) this.flat = new Uint8Array(w * h);
    if (gw !== this.w || gh !== this.h) {
      this.w = gw;
      this.h = gh;
      this.z = new Float32Array(gw * gh);
      this.v = new Float32Array(gw * gh);
      this.moving = this.bent = false;
    }
  }

  /** Holds the sheet down under a ball. All in cells. */
  press(x: number, y: number, r: number, depth: number): void {
    this.around(x, y, r, (i, q) => {
      const z = -depth * (1 - q);
      if (this.z[i] <= z) return;
      this.v[i] = Math.min(this.v[i], (z - this.z[i]) * 30);
      this.z[i] = z;
    });
  }

  /** Hits it: `speed` is in cells per second, negative is down. */
  strike(x: number, y: number, r: number, speed: number): void {
    this.around(x, y, r, (i, q) => (this.v[i] += speed * (1 - q)));
  }

  private around(x: number, y: number, r: number, each: (i: number, q: number) => void): void {
    const cx = x / GRID + 1,
      cy = y / GRID + 1,
      k = r / GRID;
    for (let j = Math.max(1, Math.ceil(cy - k)); j <= Math.min(this.h - 2, cy + k); j++)
      for (let i = Math.max(1, Math.ceil(cx - k)); i <= Math.min(this.w - 2, cx + k); i++) {
        const q = ((i - cx) ** 2 + (j - cy) ** 2) / (k * k);
        if (q < 1) each(j * this.w + i, q);
      }
    this.moving = this.bent = true;
  }

  /** Lets the waves travel. Returns whether anything still moves. */
  advance(dt: number): boolean {
    if (!this.moving) return false;
    const { w, h, z, v } = this,
      k = (WAVE / GRID) ** 2 * STEP,
      pull = PULL * STEP,
      damp = Math.exp(-DAMP * STEP);
    let speed = 0,
      depth = 0;
    this.left = Math.min(this.left + dt, 0.05);
    for (; this.left >= STEP; this.left -= STEP) {
      speed = depth = 0;
      for (let y = 1; y < h - 1; y++)
        for (let i = y * w + 1, end = i + w - 2; i < end; i++) {
          const a = z[i];
          // a little viscosity: ripples as small as the grid would only be noise
          v[i] += (v[i - 1] + v[i + 1] + v[i - w] + v[i + w] - 4 * v[i]) * 0.045;
          v[i] = (v[i] + (z[i - 1] + z[i + 1] + z[i - w] + z[i + w] - 4 * a) * k - a * pull) * damp;
        }
      for (let i = 0; i < z.length; i++) {
        z[i] += v[i] * STEP;
        speed = Math.max(speed, Math.abs(v[i]));
        depth = Math.max(depth, Math.abs(z[i]));
      }
      if (speed < 1.5) {
        this.moving = false;
        this.left = 0;
        v.fill(0);
        if (depth < 0.1) {
          z.fill(0);
          this.bent = false;
        }
        break;
      }
    }
    return this.moving;
  }

  /** Moves every pixel down the slope it is on, and shades it: the light comes from the top left. */
  bend(s: Surface): void {
    if (!this.bent) return;
    const { buffer: buf, width: w, height: h } = s,
      { z, flat, w: gw } = this;
    flat.set(buf);
    for (let y = 0; y < h; y++) {
      const v = y / GRID + 1,
        j = Math.floor(v),
        fy = v - j;
      for (let x = 0, i = y * w; x < w; x++, i++) {
        const g = (x >> 1) + 1,
          fx = (x & 1) / GRID,
          o = j * gw + g,
          a = z[o],
          b = z[o + 1],
          c = z[o + gw],
          d = z[o + gw + 1];
        const sx = ((b - a) * (1 - fy) + (d - c) * fy) / GRID,
          sy = ((c - a) * (1 - fx) + (d - b) * fx) / GRID;
        if (Math.abs(sx) + Math.abs(sy) < 0.015) continue;
        const px = Math.min(w - 1, Math.max(0, Math.round(x + sx * BEND))),
          py = Math.min(h - 1, Math.max(0, Math.round(y + sy * BEND))),
          lean = sx * 0.6 + sy * 0.8;
        // even the dark parts catch some light, or there would be no sheet to see between two words
        const light = flat[py * w + px] * Math.max(0.2, 1 + Math.min(0, lean * 1.1)) + Math.max(0, lean - 0.03) * 85;
        buf[i] = light > 255 ? 255 : light;
      }
    }
  }
}
