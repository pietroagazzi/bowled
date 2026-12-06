import { TAU } from '../shared/math.ts';
import type { ParametricSurface } from '../plugin/paint.ts';

/** Extends a closed curve into a tube of radius `r`. */
function tube(curve: (a: number) => [number, number, number], r: number): ParametricSurface {
  return (u, v) => {
    const e = 1e-3,
      a = u * TAU,
      p = curve(a),
      q = curve(a + e),
      o = curve(a - e);
    const t = [q[0] - o[0], q[1] - o[1], q[2] - o[2]],
      n = [q[0] + o[0] - 2 * p[0], q[1] + o[1] - 2 * p[1], q[2] + o[2] - 2 * p[2]];
    let l = Math.hypot(t[0], t[1], t[2]);
    const T = [t[0] / l, t[1] / l, t[2] / l],
      d = n[0] * T[0] + n[1] * T[1] + n[2] * T[2];
    const N = [n[0] - T[0] * d, n[1] - T[1] * d, n[2] - T[2] * d];
    l = Math.hypot(N[0], N[1], N[2]);
    const B = [(T[1] * N[2] - T[2] * N[1]) / l, (T[2] * N[0] - T[0] * N[2]) / l, (T[0] * N[1] - T[1] * N[0]) / l];
    const c = (Math.cos(v * TAU) * r) / l,
      s = Math.sin(v * TAU) * r;
    return [p[0] + N[0] * c + B[0] * s, p[1] + N[1] * c + B[1] * s, p[2] + N[2] * c + B[2] * s];
  };
}

/** A direction, from longitude and latitude. */
const sphere: ParametricSurface = (u, v) => {
  const a = u * TAU,
    b = (v - 0.5) * Math.PI,
    c = Math.cos(b);
  return [Math.cos(a) * c, Math.sin(b), Math.sin(a) * c];
};

const cube: ParametricSurface = (u, v) => {
  // a high norm instead of the maximum: the grid does not follow the edges, so they have to be round
  const [x, y, z] = sphere(u, v),
    m = (x ** 8 + y ** 8 + z ** 8) ** (1 / 8);
  return [(x / m) * 0.64, (y / m) * 0.64, (z / m) * 0.64];
};

const torus: ParametricSurface = (u, v) => {
  const a = u * TAU,
    b = v * TAU,
    r = 0.68 + 0.31 * Math.cos(b);
  return [Math.cos(a) * r, Math.sin(b) * 0.31, Math.sin(a) * r];
};

const knot: ParametricSurface = tube((a) => {
  const r = 0.56 + 0.24 * Math.cos(3 * a);
  return [r * Math.cos(2 * a), r * Math.sin(2 * a), 0.34 * Math.sin(3 * a)];
}, 0.17);

const bloom: ParametricSurface = (u, v) => {
  const [x, y, z] = sphere(u, v),
    r = 0.68 + 0.17 * Math.sin(u * TAU * 5) * Math.cos((v - 0.5) * Math.PI) ** 2 + 0.13 * Math.cos(v * TAU * 3);
  return [x * r, y * r, z * r];
};

const shell: ParametricSurface = (u, v) => {
  // each turn is smaller than the one before by the same ratio
  const a = u * TAU * 3.2,
    k = Math.exp(-0.16 * a) * 0.62,
    b = v * TAU,
    r = k * (1 + 0.82 * Math.cos(b));
  return [
    (Math.cos(a) * r - 0.22) * 0.84,
    (0.92 - k * 2.1 + Math.sin(b) * k * 0.82) * 0.84,
    (Math.sin(a) * r - 0.17) * 0.84,
  ];
};

const moebius: ParametricSurface = (u, v) => {
  const a = u * TAU,
    b = (v - 0.5) * 0.72,
    r = 0.64 + b * Math.cos(a / 2);
  return [Math.cos(a) * r, b * Math.sin(a / 2), Math.sin(a) * r];
};

export const builtinSurfaces: Record<string, ParametricSurface> = { sphere, cube, torus, knot, bloom, shell, moebius };
