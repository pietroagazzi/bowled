import { type Surface } from '../../src/index.ts';
import { combine, rotate, type Rotation } from '../../src/space/index.ts';

const HOLLOW = 0.02;

const dent = (x: number, y: number, cx: number, cy: number): boolean => (x - cx) ** 2 + (y - cy) ** 2 < 0.018;

/** A bowling ball, shaded one pixel at a time. */
export class Sphere {
  /** Row-major rotation, from the ball to the screen. */
  private m: Rotation = [1, 0, 0, 0, 1, 0, 0, 0, 1];

  /** Rolls as if the side facing us moved by `dx`, `dy` radii. */
  roll(dx: number, dy: number): void {
    const angle = Math.hypot(dx, dy);
    if (angle < 1e-5) return;
    this.m = combine(rotate([-dy, dx, 0], angle), this.m);
  }

  /** Shade in a direction: right, down and towards the eye. */
  shade(x: number, y: number, z: number): number {
    const m = this.m,
      u = m[0] * x + m[3] * y + m[6] * z,
      v = m[1] * x + m[4] * y + m[7] * z,
      w = m[2] * x + m[5] * y + m[8] * z;
    if (w > 0.5 && (dent(u, v, -0.2, -0.26) || dent(u, v, 0.2, -0.26) || dent(u, v, 0, 0.2))) return HOLLOW;
    return 0.62 + 0.38 * Math.sin(u * 5 + Math.sin(v * 4 + w * 3) * 2.2);
  }

  /** Draws it polished: it is lit from the top left, and mirrors near its edge what is on the panel around it. */
  paint({ buffer: buf, width: w, height: h }: Surface, cx: number, cy: number, r: number): void {
    const left = Math.max(0, Math.floor(cx - r - 1)),
      right = Math.min(w, Math.ceil(cx + r + 2)),
      ring = 1 + 1.6 / r;
    for (let y = Math.max(0, Math.floor(cy - r - 1)); y < Math.min(h, Math.ceil(cy + r + 2)); y++)
      for (let x = left; x < right; x++) {
        const nx = (x + 0.5 - cx) / r,
          ny = (y + 0.5 - cy) / r,
          q = nx * nx + ny * ny,
          i = y * w + x;
        if (q > 1) {
          // a dark ring keeps the ball apart from what is lit around it
          if (q < ring * ring) buf[i] = 0;
          continue;
        }
        const nz = Math.sqrt(1 - q),
          shade = this.shade(nx, ny, nz),
          lit = Math.max(0, -0.5 * nx - 0.62 * ny + 0.6 * nz),
          shine = lit > 0.965 ? 1 : Math.max(0, lit - 0.8) * 1.6;
        let light = shade === HOLLOW ? HOLLOW : (0.08 + lit * 0.56) * shade + shine;
        const down = 1 - 2 * nz * nz;
        if (down > 0.05) {
          // the ray that bounces off here lands on the page at this distance from the centre
          const t = Math.min(5, (1 + nz) / down),
            px = Math.round(cx + (nx + 2 * nz * nx * t) * r),
            py = Math.round(cy + (ny + 2 * nz * ny * t) * r);
          if (px >= 0 && py >= 0 && px < w && py < h) light += (buf[py * w + px] / 255) * (0.18 + 0.6 * (1 - nz) ** 2);
          light += (1 - nz) ** 3 * 0.3;
        }
        buf[i] = Math.min(255, light * 255);
      }
  }
}

/** The soft dark the ball leaves under itself. */
export function shadow({ buffer: buf, width: w, height: h }: Surface, cx: number, cy: number, r: number): void {
  for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(h, cy + r); y++)
    for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(w, cx + r); x++) {
      const q = ((x - cx) ** 2 + (y - cy) ** 2) / (r * r);
      if (q < 1) buf[y * w + x] *= 1 - 0.8 * Math.min(1, (1 - q) * 2.2);
    }
}
