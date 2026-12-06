import type { ParametricSurface } from '../../plugin/paint.ts';

/** Quads, four vertex indices each. Vertices shared by quads are shaded smoothly. */
export interface Mesh {
  /** x, y, z of every vertex. The object should fit a sphere of radius 1. */
  points: Float32Array;
  quads: Uint32Array;
  /** Vertices per side, when it is a grid: meshes with the same grid morph into each other. */
  grid?: [nu: number, nv: number];
  /**
   * For a closed mesh, which way its quads wind seen from outside: 1 clockwise on screen, -1
   * the opposite. Faces turned away can then be skipped. Leave it out for an open one.
   */
  side?: 1 | -1;
}

const NU = 96,
  NV = 28;

const built = new Map<ParametricSurface, Mesh>();

/** Samples a surface on the common grid. */
export function meshOf(surface: ParametricSurface): Mesh {
  const hit = built.get(surface);
  if (hit) return hit;
  const points = new Float32Array((NU + 1) * (NV + 1) * 3),
    quads = new Uint32Array(NU * NV * 4);
  for (let j = 0, o = 0; j <= NV; j++) for (let i = 0; i <= NU; i++, o += 3) points.set(surface(i / NU, j / NV), o);
  for (let j = 0, o = 0; j < NV; j++)
    for (let i = 0; i < NU; i++, o += 4) {
      const a = j * (NU + 1) + i;
      quads.set([a, a + 1, a + NU + 2, a + NU + 1], o);
    }
  const mesh: Mesh = { points, quads, grid: [NU + 1, NV + 1] };
  if (isClosed(points)) mesh.side = outside(points, quads);
  built.set(surface, mesh);
  return mesh;
}

/** Whether a grid meets itself along u, and along v either does the same or shrinks to a point. */
function isClosed(p: Float32Array): boolean {
  const same = (a: number, b: number) =>
    Math.abs(p[a * 3] - p[b * 3]) + Math.abs(p[a * 3 + 1] - p[b * 3 + 1]) + Math.abs(p[a * 3 + 2] - p[b * 3 + 2]) <
    1e-3;
  const row = NU + 1,
    last = NV * row;
  let wraps = true,
    poles = true;
  for (let j = 0; j <= NV; j++) if (!same(j * row, j * row + NU)) return false;
  for (let i = 0; i <= NU; i++) {
    wraps &&= same(i, last + i);
    poles &&= same(0, i) && same(last, last + i);
  }
  return wraps || poles;
}

/** The sign of the volume tells which way the quads wind. */
function outside(p: Float32Array, quads: Uint32Array): 1 | -1 {
  let volume = 0;
  for (let q = 0; q < quads.length; q += 4)
    for (const [i, j] of [
      [1, 2],
      [2, 3],
    ]) {
      const a = quads[q] * 3,
        b = quads[q + i] * 3,
        c = quads[q + j] * 3;
      volume +=
        p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) +
        p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) +
        p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    }
  return volume < 0 ? -1 : 1;
}

/** Extrudes a picture: every character that is not a space or a dot is a block. */
export function voxels(rows: readonly string[], depth = 2): Mesh {
  const h = rows.length,
    w = Math.max(1, ...rows.map((r) => r.length)),
    k = 2 / Math.hypot(w, h, depth);
  const on = (x: number, y: number, z: number) =>
    z >= 0 && z < depth && !!rows[y]?.[x] && rows[y][x] !== ' ' && rows[y][x] !== '.';
  const points: number[] = [],
    quads: number[] = [];
  const face = (x: number, y: number, z: number, corners: number[][]) => {
    const a = points.length / 3;
    for (const [i, j, l] of corners) points.push((x + i - w / 2) * k, (y + j - h / 2) * k, (z + l - depth / 2) * k);
    quads.push(a, a + 1, a + 2, a + 3);
  };
  for (let z = 0; z < depth; z++)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (!on(x, y, z)) continue;
        if (!on(x, y, z - 1))
          face(x, y, z, [
            [0, 0, 0],
            [1, 0, 0],
            [1, 1, 0],
            [0, 1, 0],
          ]);
        if (!on(x, y, z + 1))
          face(x, y, z, [
            [0, 0, 1],
            [0, 1, 1],
            [1, 1, 1],
            [1, 0, 1],
          ]);
        if (!on(x, y - 1, z))
          face(x, y, z, [
            [0, 0, 0],
            [0, 0, 1],
            [1, 0, 1],
            [1, 0, 0],
          ]);
        if (!on(x, y + 1, z))
          face(x, y, z, [
            [0, 1, 0],
            [1, 1, 0],
            [1, 1, 1],
            [0, 1, 1],
          ]);
        if (!on(x - 1, y, z))
          face(x, y, z, [
            [0, 0, 0],
            [0, 1, 0],
            [0, 1, 1],
            [0, 0, 1],
          ]);
        if (!on(x + 1, y, z))
          face(x, y, z, [
            [1, 0, 0],
            [1, 0, 1],
            [1, 1, 1],
            [1, 1, 0],
          ]);
      }
  const mesh: Mesh = { points: Float32Array.from(points), quads: Uint32Array.from(quads) };
  return { ...mesh, side: outside(mesh.points, mesh.quads) };
}
