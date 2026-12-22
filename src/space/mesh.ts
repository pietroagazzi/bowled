export type Vector = [number, number, number];

/** Triangles with a normal and a shade at each corner. Y is up. */
export interface Mesh {
  points: Float32Array;
  normals: Float32Array;
  shades: Float32Array;
  triangles: Uint32Array;
  /** Where each corner falls on a texture, two numbers from its top left, 0-1. */
  uvs?: Float32Array;
}

class Builder {
  private points: number[] = [];
  private normals: number[] = [];
  private shades: number[] = [];
  private triangles: number[] = [];
  private uvs: number[] = [];

  corner(p: Vector, n: Vector, shade = 1, u = 0, v = 0): number {
    this.uvs.push(u, v);
    const d = Math.hypot(...n) || 1;
    this.points.push(...p);
    this.normals.push(n[0] / d, n[1] / d, n[2] / d);
    this.shades.push(shade);
    return this.shades.length - 1;
  }

  /** Turns the triangle to face the way its normals do, so that builders need not mind the order. */
  triangle(a: number, b: number, c: number): void {
    const at = (list: number[], i: number) => list.slice(i * 3, i * 3 + 3);
    const [p, q, r] = [a, b, c].map((i) => at(this.points, i)),
      [n, m, o] = [a, b, c].map((i) => at(this.normals, i));
    const u = q.map((v, i) => v - p[i]),
      v = r.map((w, i) => w - p[i]);
    const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (Math.hypot(...face) < 1e-9) return;
    const facing = face.reduce((sum, f, i) => sum + f * (n[i] + m[i] + o[i]), 0);
    this.triangles.push(a, ...(facing > 0 ? [b, c] : [c, b]));
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  /** A box from its lowest corner, leaving out the sides listed in `hidden`. */
  box([x, y, z]: Vector, [w, h, d]: Vector, shade = 1, hidden: string[] = []): void {
    const sides: Record<string, [Vector, Vector[]]> = {
      left: [[-1, 0, 0], [[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]]],
      right: [[1, 0, 0], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]],
      bottom: [[0, -1, 0], [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]],
      top: [[0, 1, 0], [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]]],
      back: [[0, 0, -1], [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]]],
      front: [[0, 0, 1], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]],
    }; // prettier-ignore
    for (const [name, [normal, corners]] of Object.entries(sides)) {
      if (hidden.includes(name)) continue;
      const [a, b, c, e] = corners.map(([i, j, k]) => {
        // the whole of a texture on each side, upright and read from outside
        const u = { left: k, right: 1 - k, top: i, bottom: i, back: 1 - i, front: i }[name]!,
          v = name === 'top' ? k : name === 'bottom' ? 1 - k : 1 - j;
        return this.corner([x + i * w, y + j * h, z + k * d], normal, shade, u, v);
      });
      this.quad(a, b, c, e);
    }
  }

  build(): Mesh {
    return {
      points: new Float32Array(this.points),
      normals: new Float32Array(this.normals),
      shades: new Float32Array(this.shades),
      triangles: new Uint32Array(this.triangles),
      uvs: new Float32Array(this.uvs),
    };
  }
}

/** Radius, height and, if it is not white, shade. */
export type Turn = [r: number, y: number, shade?: number];

/** Turned on a lathe, bottom to top. Within a section the surface is smooth; between sections it has an edge. */
export function latheMesh(sections: readonly (readonly Turn[])[], sides = 16): Mesh {
  const out = new Builder();
  for (const section of sections) {
    const rings = section.map(([r, y, shade], i) => {
      const [r0, y0] = section[Math.max(0, i - 1)],
        [r1, y1] = section[Math.min(section.length - 1, i + 1)];
      return Array.from({ length: sides + 1 }, (_, k) => {
        const a = (k / sides) * Math.PI * 2,
          x = Math.sin(a),
          z = Math.cos(a);
        const v = 1 - i / Math.max(1, section.length - 1);
        return out.corner([x * r, y, z * r], [x * (y1 - y0), r0 - r1, z * (y1 - y0)], shade, k / sides, v);
      });
    });
    for (let i = 1; i < rings.length; i++)
      for (let k = 0; k < sides; k++) out.quad(rings[i - 1][k], rings[i - 1][k + 1], rings[i][k + 1], rings[i][k]);
  }
  return out.build();
}

/** A box standing on the ground, centred on the origin. */
export function boxMesh(w: number, h: number, d: number, shade = 1): Mesh {
  const out = new Builder();
  out.box([-w / 2, 0, -d / 2], [w, h, d], shade);
  return out.build();
}

/** The `#` of rows of text as blocks of side `cell`, as thick as `depth`, standing on the ground. */
export function extrudeMesh(rows: readonly string[], cell: number, depth: number): Mesh {
  const out = new Builder(),
    width = Math.max(...rows.map((row) => row.length)),
    lit = (x: number, y: number) => rows[y]?.[x] === '#';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!lit(x, y)) continue;
      const hidden = Object.entries({
        left: lit(x - 1, y),
        right: lit(x + 1, y),
        top: lit(x, y - 1),
        bottom: lit(x, y + 1),
      });
      out.box(
        [(x - width / 2) * cell, (rows.length - 1 - y) * cell, -depth / 2],
        [cell, cell, depth],
        1,
        hidden.filter(([, covered]) => covered).map(([name]) => name),
      );
    }
  });
  return out.build();
}

/**
 * A tube along a closed path, which `path` runs through once as `t` goes from 0 to 1: a ring, a knot.
 */
export function tubeMesh(path: (t: number) => Vector, radius: number, steps = 96, sides = 10): Mesh {
  const out = new Builder(),
    points = Array.from({ length: steps }, (_, i) => path(i / steps)),
    ways = points.map((_, i) => {
      const [a, b] = [points[(i + steps - 1) % steps], points[(i + 1) % steps]];
      return unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    });
  /** `v` without what it has along `way`. */
  const across = (v: Vector, way: Vector): Vector => {
    const d = v[0] * way[0] + v[1] * way[1] + v[2] * way[2];
    return unit([v[0] - way[0] * d, v[1] - way[1] * d, v[2] - way[2] * d]);
  };
  // carried along the path, so that the sides of the tube do not twist where the path turns
  const sidesOf: Vector[] = [across(Math.abs(ways[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], ways[0])];
  for (let i = 1; i <= steps; i++) sidesOf.push(across(sidesOf[i - 1], ways[i % steps]));
  // back at the start it has turned by some angle: each step takes its share of it back
  const last = sidesOf[steps],
    up = cross(ways[0], sidesOf[0]),
    dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    twist = Math.atan2(dot(last, up), dot(last, sidesOf[0]));
  const rings = Array.from({ length: steps + 1 }, (_, i) => {
    const p = points[i % steps],
      s = sidesOf[i],
      u = cross(ways[i % steps], s);
    return Array.from({ length: sides + 1 }, (_, k) => {
      const a = (k / sides) * Math.PI * 2 - (twist * i) / steps,
        n = [0, 1, 2].map((j) => s[j] * Math.cos(a) + u[j] * Math.sin(a)) as Vector;
      return out.corner([p[0] + n[0] * radius, p[1] + n[1] * radius, p[2] + n[2] * radius], n, 1, i / steps, k / sides);
    });
  });
  for (let i = 0; i < steps; i++)
    for (let k = 0; k < sides; k++) out.quad(rings[i][k], rings[i][k + 1], rings[i + 1][k + 1], rings[i + 1][k]);
  return out.build();
}

/**
 * A mesh from your own points and triangles, three indices each, counterclockwise from outside.
 * Its faces are flat unless it is `smooth`.
 */
export function createMesh(
  points: readonly Vector[],
  triangles: ArrayLike<number>,
  { smooth = false, uvs }: { smooth?: boolean; uvs?: readonly (readonly [number, number])[] } = {},
): Mesh {
  const faces: Vector[] = [],
    sums = points.map((): Vector => [0, 0, 0]);
  for (let i = 0; i < triangles.length; i += 3) {
    const [p, q, r] = [points[triangles[i]], points[triangles[i + 1]], points[triangles[i + 2]]];
    const n = cross([q[0] - p[0], q[1] - p[1], q[2] - p[2]], [r[0] - p[0], r[1] - p[1], r[2] - p[2]]);
    faces.push(n);
    // not made unit: a large face weighs more than a small one
    for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) sums[triangles[i + k]][j] += n[j];
  }
  const normals = Array.from(triangles, (corner, i) => unit(smooth ? sums[corner] : faces[Math.floor(i / 3)]));
  return {
    points: new Float32Array(Array.from(triangles, (corner) => points[corner]).flat()),
    normals: new Float32Array(normals.flat()),
    shades: new Float32Array(triangles.length).fill(1),
    triangles: Uint32Array.from(triangles, (_, i) => i),
    uvs: uvs && new Float32Array(Array.from(triangles, (corner) => uvs[corner]).flat()),
  };
}

export const cross = (a: Vector, b: Vector): Vector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export const unit = (v: Vector): Vector => {
  const d = Math.hypot(...v) || 1;
  return [v[0] / d, v[1] / d, v[2] / d];
};
