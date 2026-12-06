import { clamp01 } from '../../shared/math.ts';
/**
 * A small software rasteriser: depth buffer, perspective, one light lookup per pixel.
 * Normals are interpolated and looked up in a table lit once per frame ("matcap"), so a
 * highlight costs the same as flat grey.
 */
export type Shade = 'solid' | 'chrome' | 'xray' | 'hatch' | 'wire' | 'dots';

/** Distance of the eye, in object radii. */
export const EYE = 4.2;

const LUT = 64;

export class Raster {
  w = 0;
  h = 0;
  /** Samples per pixel and axis: 1 or 2. */
  ss = 1;
  /** Light of the pixels in `lit`, row by row. */
  light = new Uint8Array(0);
  /** The pixels that can be lit: the object rarely fills its box, so only these are resolved and copied. */
  lit = { x: 0, y: 0, w: 0, h: 0 };
  /** 1 / distance from the eye; 0 is empty. */
  depth = new Float32Array(0);
  private acc = new Float32Array(0);
  private table = new Float32Array(LUT * LUT);
  private key = '';
  /** Samples written since the last clear, inclusive; empty when x1 < x0. Everything outside is zero. */
  private x0 = 0;
  private y0 = 0;
  private x1 = -1;
  private y1 = -1;

  resize(w: number, h: number, ss: number): void {
    if (this.w === w * ss && this.h === h * ss && this.ss === ss) return;
    this.ss = ss;
    this.w = w * ss;
    this.h = h * ss;
    const n = this.w * this.h;
    this.light = new Uint8Array(w * h);
    this.depth = new Float32Array(n);
    this.acc = new Float32Array(n);
    this.x1 = this.y1 = -1;
  }

  /** Marks samples as written. */
  private touch(x0: number, y0: number, x1: number, y1: number): void {
    if (this.x1 < this.x0) {
      this.x0 = x0;
      this.y0 = y0;
      this.x1 = x1;
      this.y1 = y1;
      return;
    }
    if (x0 < this.x0) this.x0 = x0;
    if (y0 < this.y0) this.y0 = y0;
    if (x1 > this.x1) this.x1 = x1;
    if (y1 > this.y1) this.y1 = y1;
  }

  /** Lights the table. The vector points towards the light, in view space, z towards the eye. */
  relight(shade: Shade, lx: number, ly: number, lz: number): void {
    const key = `${shade},${lx.toFixed(2)},${ly.toFixed(2)},${lz.toFixed(2)}`;
    if (key === this.key) return;
    this.key = key;
    const l = Math.hypot(lx, ly, lz) || 1,
      hl = Math.hypot(lx / l, ly / l, lz / l + 1) || 1;
    for (let j = 0, o = 0; j < LUT; j++)
      for (let i = 0; i < LUT; i++, o++) {
        const x = (i + 0.5) / 31.5 - 1.016,
          y = (j + 0.5) / 31.5 - 1.016,
          z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
        const diffuse = (x * lx + y * ly + z * lz) / l,
          rim = (1 - z) ** 3;
        const spec = Math.max(0, (x * lx + y * ly + z * (lz + l)) / l / hl);
        if (shade === 'xray') this.table[o] = 0.04 + 0.5 * (1 - z) ** 2;
        else if (shade === 'chrome') {
          // a horizon seen in the reflection, with a lamp above it
          const ry = 2 * z * y,
            sky = ry < 0 ? 0.16 + 0.5 * Math.min(1, -ry * 1.1) ** 1.4 : 0.5 * Math.max(0, 1 - ry * 2.3);
          const edge = Math.exp(-((ry * 9) ** 2)),
            band = 0.14 * Math.sin(2 * z * x * 7 + ry * 3);
          this.table[o] =
            Math.max(0, sky + edge * 0.35 + band * (1 - rim)) * (0.62 + 0.38 * Math.max(0, diffuse)) +
            spec ** 40 * 1.1 +
            rim * 0.25;
        } else {
          const wrap = Math.max(0, diffuse * 0.88 + 0.12);
          // a weak second light from the other side keeps the shape readable in the shadow
          this.table[o] = 0.06 + wrap * wrap * 0.7 + Math.max(0, -diffuse) * 0.14 + spec ** 30 * 0.6 + rim * 0.2;
        }
      }
  }

  clear(): void {
    const { x0, x1, w, depth, acc } = this;
    for (let y = this.y0; y <= this.y1 && x0 <= x1; y++) {
      depth.fill(0, y * w + x0, y * w + x1 + 1);
      acc.fill(0, y * w + x0, y * w + x1 + 1);
    }
    this.x1 = this.y1 = -1;
  }

  /**
   * `side` skips the faces turned away: 0 keeps them all. `P` is x, y (samples) and 1/distance per vertex, `N` the view-space normals, on the side given by the winding.
   */
  fill(P: Float32Array, N: Float32Array, quads: Uint32Array, shade: Shade, additive: boolean, side = 0): void {
    const dark = shade === 'wire' || shade === 'dots';
    // Faces turned away are dropped here rather than in `triangle`: on a closed mesh that is half
    // of them, and each call costs more than the test.
    for (let q = 0; q < quads.length; q += 4) {
      const a = quads[q] * 3,
        b = quads[q + 1] * 3,
        c = quads[q + 2] * 3,
        d = quads[q + 3] * 3;
      const ax = P[a],
        ay = P[a + 1],
        cx = P[c] - ax,
        cy = P[c + 1] - ay;
      let area = (P[b] - ax) * cy - (P[b + 1] - ay) * cx;
      if (!((area > -1e-6 && area < 1e-6) || area * side < 0)) this.triangle(P, N, a, b, c, area, dark, additive);
      area = cx * (P[d + 1] - ay) - cy * (P[d] - ax);
      if (!((area > -1e-6 && area < 1e-6) || area * side < 0)) this.triangle(P, N, a, c, d, area, dark, additive);
    }
  }

  /**
   * `a, b, c` are offsets into `P` and `N`, `area` the signed area (twice) of the triangle on screen.
   * `dark` only fills the depth buffer, for shades that draw lines or points over it.
   */
  private triangle(
    P: Float32Array,
    N: Float32Array,
    a: number,
    b: number,
    c: number,
    area: number,
    dark: boolean,
    additive: boolean,
  ): void {
    const ax = P[a],
      ay = P[a + 1],
      bx = P[b],
      by = P[b + 1],
      cx = P[c],
      cy = P[c + 1];
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)),
      x1 = Math.min(this.w - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)),
      y1 = Math.min(this.h - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
    if (x1 < x0 || y1 < y0) return;
    this.touch(x0, y0, x1, y1);
    // the side turned away shows its own face: surfaces need not be closed
    const inv = 1 / area,
      flip = area < 0 ? -31.5 : 31.5,
      { depth, acc, table, w } = this;
    const u1 = (cy - ay) * inv,
      u2 = -(cx - ax) * inv,
      v1 = -(by - ay) * inv,
      v2 = (bx - ax) * inv;
    const za = P[a + 2],
      zb = P[b + 2] - za,
      zc = P[c + 2] - za;
    const na = N[a] * flip + 32,
      nb = (N[b] - N[a]) * flip,
      nc = (N[c] - N[a]) * flip;
    const ma = N[a + 1] * flip + 32,
      mb = (N[b + 1] - N[a + 1]) * flip,
      mc = (N[c + 1] - N[a + 1]) * flip;
    // along a row u, v and w = 1 - u - v are linear in x: each bounds the span from one side,
    // so the row is filled from its first covered sample to its last without testing the others
    const w1 = -(u1 + v1),
      iu = u1 ? 1 / u1 : 0,
      iv = v1 ? 1 / v1 : 0,
      iw = w1 ? 1 / w1 : 0;
    const dz = u1 * zb + v1 * zc,
      dn = u1 * nb + v1 * nc,
      dm = u1 * mb + v1 * mc;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - ay;
      // u, v and w at x = 0
      const cu = (0.5 - ax) * u1 + dy * u2,
        cv = (0.5 - ax) * v1 + dy * v2,
        cw = 1 - cu - cv;
      let lo = x0,
        hi = x1;
      if (u1 > 0) lo = Math.max(lo, Math.ceil((-1e-5 - cu) * iu));
      else if (u1 < 0) hi = Math.min(hi, Math.floor((-1e-5 - cu) * iu));
      else if (cu < -1e-5) continue;
      if (v1 > 0) lo = Math.max(lo, Math.ceil((-1e-5 - cv) * iv));
      else if (v1 < 0) hi = Math.min(hi, Math.floor((-1e-5 - cv) * iv));
      else if (cv < -1e-5) continue;
      if (w1 > 0) lo = Math.max(lo, Math.ceil((-1e-5 - cw) * iw));
      else if (w1 < 0) hi = Math.min(hi, Math.floor((-1e-5 - cw) * iw));
      else if (cw < -1e-5) continue;
      if (hi < lo) continue;
      const u = cu + lo * u1,
        v = cv + lo * v1;
      let z = za + u * zb + v * zc,
        n = na + u * nb + v * nc,
        m = ma + u * mb + v * mc;
      for (let o = y * w + lo, end = y * w + hi; o <= end; o++, z += dz, n += dn, m += dm) {
        if (z > depth[o]) depth[o] = z;
        else if (!additive) continue;
        if (dark) continue;
        const t = table[(((m | 0) & 63) << 6) | ((n | 0) & 63)];
        if (additive) acc[o] += t;
        else acc[o] = t;
      }
    }
  }

  /** A line hidden by what is in front of it. Nearer is brighter. */
  line(P: Float32Array, a: number, b: number, k: number): void {
    a *= 3;
    b *= 3;
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(P[b] - P[a]), Math.abs(P[b + 1] - P[a + 1]))));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      this.point(
        P[a] + (P[b] - P[a]) * t,
        P[a + 1] + (P[b + 1] - P[a + 1]) * t,
        P[a + 2] + (P[b + 2] - P[a + 2]) * t,
        k,
      );
    }
  }

  point(x: number, y: number, z: number, k: number): void {
    x |= 0;
    y |= 0;
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const o = y * this.w + x;
    if (z < this.depth[o] - 0.004) return;
    const near = clamp01((z - 0.19) / 0.12),
      v = k * (0.22 + 0.78 * near);
    if (v > this.acc[o]) {
      this.acc[o] = v;
      this.touch(x, y, x, y);
    }
  }

  /** Which pixels of `lit` the object covers, lit or not. Call after `resolve`. */
  silhouette(): Uint8Array {
    const { ss, w, depth, lit } = this,
      mask = new Uint8Array(lit.w * lit.h);
    for (let y = 0, i = 0; y < lit.h; y++)
      for (let x = 0; x < lit.w; x++, i++) mask[i] = depth[((lit.y + y) * w + lit.x + x) * ss] ? 1 : 0;
    return mask;
  }

  /** Averages the samples into one light per pixel, for the pixels in `lit`. */
  resolve(shade: Shade, gain: number): Uint8Array {
    const { ss, w, acc, light } = this,
      k = (255 * gain) / (ss * ss);
    // whole pixels around the samples written
    const empty = this.x1 < this.x0,
      X0 = empty ? 0 : Math.floor(this.x0 / ss),
      Y0 = empty ? 0 : Math.floor(this.y0 / ss),
      X1 = empty ? 0 : Math.floor(this.x1 / ss) + 1,
      Y1 = empty ? 0 : Math.floor(this.y1 / ss) + 1;
    this.lit = { x: X0, y: Y0, w: X1 - X0, h: Y1 - Y0 };
    if (shade === 'hatch') {
      for (let y = Y0, o = 0; y < Y1; y++)
        for (let x = X0, p = (y * w + x) * ss; x < X1; x++, o++, p += ss) {
          let v = acc[p] > 1 ? 1 : acc[p];
          if (ss === 2) {
            const b = acc[p + 1],
              q = p + w,
              c = acc[q],
              d = acc[q + 1];
            v += (b > 1 ? 1 : b) + (c > 1 ? 1 : c) + (d > 1 ? 1 : d);
          }
          v *= k;
          // engraving: the darker the tone, the fewer strokes are left
          if (v > 0) {
            const d = (x + y) & 3,
              e = (x - y + 4096) & 3;
            v =
              v > 205
                ? 255
                : v > 150
                  ? d
                    ? 255
                    : 60
                  : v > 92
                    ? d & 1
                      ? 235
                      : 0
                    : v > 44
                      ? d
                        ? 0
                        : 215
                      : d || e
                        ? 0
                        : 150;
          }
          light[o] = v;
        }
    } else if (ss === 2) {
      for (let y = Y0, o = 0; y < Y1; y++)
        for (let x = X0, p = (y * w + x) * 2; x < X1; x++, o++, p += 2) {
          const a = acc[p],
            b = acc[p + 1],
            q = p + w,
            c = acc[q],
            d = acc[q + 1];
          light[o] = ((a > 1 ? 1 : a) + (b > 1 ? 1 : b) + (c > 1 ? 1 : c) + (d > 1 ? 1 : d)) * k;
        }
    } else {
      for (let y = Y0, o = 0; y < Y1; y++)
        for (let p = y * w + X0, end = y * w + X1; p < end; p++, o++) {
          const a = acc[p];
          light[o] = (a > 1 ? 1 : a) * k;
        }
    }
    return light;
  }
}
