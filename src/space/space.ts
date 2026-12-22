import { cross, unit, type Mesh, type Vector } from './mesh.ts';

/** Row-major 3 × 3 matrix. */
export type Rotation = readonly number[];

const STILL: Rotation = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** A turn of `angle` radians about an axis, counterclockwise when the axis points at you. */
export function rotate(axis: Vector, angle: number): Rotation {
  const [x, y, z] = unit(axis),
    c = Math.cos(angle),
    s = Math.sin(angle),
    t = 1 - c;
  return [
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c,
  ]; // prettier-ignore
}

/** Two rotations in one: `b` first, then `a`. */
export const combine = (a: Rotation, b: Rotation): Rotation =>
  a.map((_, i) => {
    const row = i - (i % 3),
      col = i % 3;
    return a[row] * b[col] + a[row + 1] * b[col + 3] + a[row + 2] * b[col + 6];
  });

/** A picture of light, one byte per pixel: a `Surface` is one. */
export interface Texture {
  width: number;
  height: number;
  buffer: Uint8Array;
}

interface Common {
  /** Where its origin is; `[0, 0, 0]` by default. */
  at?: Vector;
  /** Share of the light it gives back, 0-1. */
  shade?: number;
  /** Strength of the highlight, 0 = matt. */
  gloss?: number;
  /** Gives light of its own: it is drawn at full `shade` and casts no shadow. */
  lit?: boolean;
}
export type SpaceObject = Common &
  (
    | {
        mesh: Mesh;
        rotation?: Rotation;
        /** Multiplies the shade, placed by the `uvs` of the mesh, and repeated beyond them. */
        texture?: Texture;
        /** Only the edges of the triangles, those behind included. */
        wire?: boolean;
      }
    /** A perfect sphere around `at`. `pattern` gives the shade in the direction of a normal. */
    | { radius: number; pattern?: (x: number, y: number, z: number) => number }
  );

const ORIGIN: Vector = [0, 0, 0];

/** A point of view. Y is up, and distances are in whatever unit the objects are. */
class Eye {
  eye: Vector = [0, 0, 1];
  right: Vector = [1, 0, 0];
  up: Vector = [0, 1, 0];
  ahead: Vector = [0, 0, -1];
  /** Pixels per unit, one unit away. */
  focal = 1;
  /** The pixel straight ahead. */
  cx = 0;
  cy = 0;

  protected face(from: Vector, to: Vector): void {
    this.eye = from;
    this.ahead = unit([to[0] - from[0], to[1] - from[1], to[2] - from[2]]);
    // looking straight up or down, any side will do
    const steep = Math.abs(this.ahead[1]) > 0.9999;
    this.right = unit(cross(this.ahead, steep ? [0, 0, -1] : [0, 1, 0]));
    this.up = cross(this.right, this.ahead);
  }

  /** Column, row and distance of a point: where to draw a label. */
  project(x: number, y: number, z: number): Vector {
    const { eye, right: r, up: u, ahead: a } = this;
    x -= eye[0];
    y -= eye[1];
    z -= eye[2];
    const far = x * a[0] + y * a[1] + z * a[2],
      k = this.focal / far;
    return [this.cx + (x * r[0] + y * r[1] + z * r[2]) * k, this.cy - (x * u[0] + y * u[1] + z * u[2]) * k, far];
  }
}

export interface CameraOptions {
  /** Height of the picture over that of what it takes in, one unit away: more is closer. */
  zoom?: number;
  /** Where `to` falls in the picture, 0-1 across and down. */
  center?: readonly [number, number];
}

export class Camera extends Eye {
  private zoom = 1;
  private center: readonly [number, number] = [0.5, 0.5];
  private size = { w: 0, h: 0 };

  /** Stands at `from` and points at `to`. What is left out of the options stays as it was. */
  look(from: Vector, to: Vector, { zoom = this.zoom, center = this.center }: CameraOptions = {}): this {
    this.face(from, to);
    this.zoom = zoom;
    this.center = center;
    return this.fit(this.size.w, this.size.h);
  }

  /** Called by the space when its size changes. */
  fit(w: number, h: number): this {
    this.size = { w, h };
    this.focal = this.zoom * h;
    this.cx = this.center[0] * w;
    this.cy = this.center[1] * h;
    return this;
  }
}

export interface LampOptions {
  from: Vector;
  to?: Vector;
  /** Radius around `to` in which things cast shadows; half the distance by default. Less is sharper. */
  reach?: number;
  power?: number;
}

/** A light. It sees as a camera does: what it does not see is in shadow. */
export class Lamp extends Eye {
  power: number;
  /** @internal */
  readonly shadow = new View(SHADOW, SHADOW, true);

  constructor({ from, to, reach, power = 1 }: LampOptions) {
    super();
    this.power = power;
    this.cx = this.cy = SHADOW / 2;
    this.aim(from, to, reach);
  }

  aim(from: Vector, to: Vector = ORIGIN, reach?: number): this {
    const far = Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]);
    this.face(from, to);
    this.focal = ((SHADOW / 2) * far) / (reach ?? far / 2);
    return this;
  }
}

export interface Floor {
  /** Share of the light it gives back, 0-1, everywhere or at a point. Where it is 0 there is no floor. */
  shade: number | ((x: number, z: number) => number);
  height?: number;
  /** How much it mirrors what stands on it, 0-1. */
  polish?: number;
}

/** What a camera sees at each pixel. Depths are kept as 1 / distance: 0 is nothing, more is nearer. */
class View {
  readonly w: number;
  readonly h: number;
  readonly depth: Float32Array;
  readonly normal: Float32Array;
  readonly shade: Float32Array;
  readonly gloss: Float32Array;

  constructor(w: number, h: number, depthOnly = false) {
    const n = w * h,
      surface = depthOnly ? 0 : n;
    this.w = w;
    this.h = h;
    this.depth = new Float32Array(n);
    this.normal = new Float32Array(surface * 3);
    this.shade = new Float32Array(surface);
    this.gloss = new Float32Array(surface);
  }
}

/** Closer than this to the camera, nothing is drawn. */
const NEAR = 0.01;
/** Side of a shadow map. */
const SHADOW = 320;
/** Marks a pixel that gives light of its own. */
const LIT = -1;
/** Numbers kept for a corner: column, row, 1 / distance (0 if behind), normal, shade, u, v. */
const CORNER = 9;

/** How the triangles of one object are painted. */
interface Paint {
  view: View;
  /** -1 for a mirrored view. */
  flip: number;
  shade: number;
  gloss: number;
  texture?: Texture;
  wire?: boolean;
}

/** Light of a texture at a point, 0-1. */
function sample({ width, height, buffer }: Texture, u: number, v: number): number {
  const x = Math.floor((u - Math.floor(u)) * width),
    y = Math.floor((v - Math.floor(v)) * height);
  return buffer[y * width + x] / 255;
}

/**
 * A small 3D renderer in plain JavaScript: meshes and spheres, lamps with soft shadows, and a floor
 * that can be polished. It makes a picture of light levels, for `Surface.drawSpace`, and needs no DOM.
 */
export class Space {
  width = 0;
  height = 0;
  readonly camera = new Camera();
  objects: SpaceObject[] = [];
  lamps: Lamp[] = [];
  floor: Floor | null = null;
  /** Light that comes from everywhere, 0-1. */
  ambient = 0.12;
  /** The last picture, one byte per pixel. */
  light = new Uint8Array(0);

  private view = new View(0, 0);
  private mirror = new View(0, 0);
  /** Corners of the mesh being drawn, projected, and their turned normals. */
  private corners = new Float32Array(0);
  /** The same corners as the camera sees them, before projection: right, up and ahead. */
  private places = new Float32Array(0);

  constructor(width = 0, height = 0) {
    this.resize(width, height);
  }

  resize(width: number, height: number): this {
    width = Math.max(0, Math.round(width));
    height = Math.max(0, Math.round(height));
    this.camera.fit(width, height);
    if (width === this.width && height === this.height) return this;
    this.width = width;
    this.height = height;
    this.view = new View(width, height);
    // made when there is a floor that needs it
    this.mirror = new View(0, 0);
    this.light = new Uint8Array(width * height);
    return this;
  }

  /** Takes the picture again and returns it. */
  render(): Uint8Array {
    const { view, camera, light, floor, width: w, height: h } = this,
      polish = floor?.polish ?? 0,
      level = floor?.height ?? 0,
      shadeOf = floor?.shade ?? 0;
    for (const lamp of this.lamps) if (lamp.power > 0) this.pass(lamp, lamp.shadow);
    this.pass(camera, view);
    if (polish && this.mirror.depth.length !== view.depth.length) this.mirror = new View(w, h);
    const { mirror } = this;
    if (polish) this.pass(camera, mirror, level);
    const { eye, right, up, ahead, focal, cx, cy } = camera,
      above = eye[1] - level;
    for (let y = 0, i = 0; y < h; y++) {
      const v = (cy - y - 0.5) / focal;
      for (let x = 0; x < w; x++, i++) {
        const u = (x + 0.5 - cx) / focal,
          dx = ahead[0] + right[0] * u + up[0] * v,
          dy = ahead[1] + right[1] * u + up[1] * v,
          dz = ahead[2] + right[2] * u + up[2] * v;
        const near = view.depth[i],
          ground = floor && above > 0 && dy < 0 ? -dy / above : 0;
        let value = 0,
          shade = 0,
          px = 0,
          pz = 0;
        if (ground && near <= ground) {
          px = eye[0] + dx / ground;
          pz = eye[2] + dz / ground;
          shade = typeof shadeOf === 'number' ? shadeOf : shadeOf(px, pz);
        }
        if (shade > 0) {
          value = this.shine(px, level, pz, 0, 1, 0, shade, 0);
          const deep = polish ? mirror.depth[i] : 0;
          // farther than the floor, or it would be something in front of its edge
          if (deep && deep <= ground) {
            const s = 1 / deep;
            value +=
              polish * this.surface(mirror, i, eye[0] + dx * s, 2 * level - eye[1] - dy * s, eye[2] + dz * s, -1);
          }
        } else if (near) {
          const t = 1 / near;
          value = this.surface(view, i, eye[0] + dx * t, eye[1] + dy * t, eye[2] + dz * t, 1);
        }
        // the eye, and so a screen, tells dark tones apart better than bright ones
        light[i] = Math.min(255, Math.sqrt(value) * 255);
      }
    }
    return light;
  }

  /** Light of what a view holds at pixel `i`, which is at `x, y, z`. `flip` is -1 for a mirrored view. */
  private surface(view: View, i: number, x: number, y: number, z: number, flip: number): number {
    const shade = view.shade[i],
      gloss = view.gloss[i],
      n = view.normal;
    if (gloss === LIT) return shade;
    return this.shine(x, y, z, n[i * 3], n[i * 3 + 1] * flip, n[i * 3 + 2], shade, gloss);
  }

  /** Light that leaves a point of a surface towards the camera. */
  private shine(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    shade: number,
    gloss: number,
  ): number {
    let value = shade * this.ambient * (0.65 + 0.35 * ny);
    for (const lamp of this.lamps) {
      if (lamp.power <= 0) continue;
      let lx = lamp.eye[0] - x,
        ly = lamp.eye[1] - y,
        lz = lamp.eye[2] - z;
      const far = Math.sqrt(lx * lx + ly * ly + lz * lz);
      lx /= far;
      ly /= far;
      lz /= far;
      const facing = nx * lx + ny * ly + nz * lz;
      if (facing <= 0) continue;
      const seen = lamp.power * this.seen(lamp, x, y, z, nx, ny, nz);
      if (!seen) continue;
      value += shade * facing * seen;
      if (!gloss) continue;
      const eye = this.camera.eye;
      let ex = eye[0] - x,
        ey = eye[1] - y,
        ez = eye[2] - z;
      const e = Math.sqrt(ex * ex + ey * ey + ez * ez);
      ex = ex / e + lx;
      ey = ey / e + ly;
      ez = ez / e + lz;
      const s = Math.max(0, nx * ex + ny * ey + nz * ez) / Math.sqrt(ex * ex + ey * ey + ez * ez);
      value += gloss * s ** 40 * seen;
    }
    return value;
  }

  /** Share of the lamp that reaches a point: the average of a few looks, for a soft edge. */
  private seen(lamp: Lamp, x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
    const { eye, right: r, up: u, ahead: a, focal } = lamp,
      depth = lamp.shadow.depth;
    x -= eye[0];
    y -= eye[1];
    z -= eye[2];
    const far = x * a[0] + y * a[1] + z * a[2];
    if (far <= 0) return 1;
    const k = focal / far,
      // off the surface by a cell of the map, or it would cast a shadow on itself
      off = 1.5 / k;
    x += nx * off;
    y += ny * off;
    z += nz * off;
    const sx = SHADOW / 2 + (x * r[0] + y * r[1] + z * r[2]) * k,
      sy = SHADOW / 2 - (x * u[0] + y * u[1] + z * u[2]) * k;
    if (sx < 2 || sy < 2 || sx >= SHADOW - 2 || sy >= SHADOW - 2) return 1;
    const limit = 1.004 / far;
    let open = 0;
    for (let j = -1; j <= 1; j++) {
      const row = ((sy + j * 1.3) | 0) * SHADOW;
      for (let i = -1; i <= 1; i++) if (depth[row + ((sx + i * 1.3) | 0)] < limit) open++;
    }
    return open / 9;
  }

  /** Draws every object as `camera` sees it or, given the height of a mirror, as it sees it there. */
  private pass(camera: Eye, view: View, mirror?: number): void {
    view.depth.fill(0);
    const surfaces = view.shade.length > 0;
    for (const object of this.objects) {
      if (object.lit && !surfaces) continue;
      if ('mesh' in object) this.drawMesh(object, camera, view, mirror);
      else this.drawSphere(object, object.radius, object.pattern, camera, view, mirror);
    }
  }

  private drawMesh(object: Extract<SpaceObject, { mesh: Mesh }>, camera: Eye, view: View, mirror?: number): void {
    const { points: p, normals: q, shades, triangles, uvs } = object.mesh,
      m = object.rotation ?? STILL,
      count = shades.length,
      flip = mirror === undefined ? 1 : -1,
      at = object.at ?? ORIGIN,
      rise = mirror === undefined ? at[1] : 2 * mirror - at[1];
    // four more than the mesh has, for the corners that clipping a triangle makes
    if (this.places.length < (count + 4) * 3) {
      this.corners = new Float32Array((count + 4) * CORNER);
      this.places = new Float32Array((count + 4) * 3);
    }
    const c = this.corners,
      seen = this.places,
      { eye, right: r, up: u, ahead: a, focal, cx, cy } = camera;
    for (let i = 0, k = 0, o = 0; i < count; i++, k += 3, o += CORNER) {
      const x = m[0] * p[k] + m[1] * p[k + 1] + m[2] * p[k + 2] + at[0] - eye[0],
        y = (m[3] * p[k] + m[4] * p[k + 1] + m[5] * p[k + 2]) * flip + rise - eye[1],
        z = m[6] * p[k] + m[7] * p[k + 1] + m[8] * p[k + 2] + at[2] - eye[2],
        right = x * r[0] + y * r[1] + z * r[2],
        up = x * u[0] + y * u[1] + z * u[2],
        far = x * a[0] + y * a[1] + z * a[2],
        s = focal / far;
      seen[k] = right;
      seen[k + 1] = up;
      seen[k + 2] = far;
      c[o] = cx + right * s;
      c[o + 1] = cy - up * s;
      c[o + 2] = far < NEAR ? 0 : 1 / far;
      c[o + 3] = m[0] * q[k] + m[1] * q[k + 1] + m[2] * q[k + 2];
      c[o + 4] = (m[3] * q[k] + m[4] * q[k + 1] + m[5] * q[k + 2]) * flip;
      c[o + 5] = m[6] * q[k] + m[7] * q[k + 1] + m[8] * q[k + 2];
      c[o + 6] = shades[i];
      c[o + 7] = uvs ? uvs[i * 2] : 0;
      c[o + 8] = uvs ? uvs[i * 2 + 1] : 0;
    }
    const paint: Paint = {
      view,
      flip,
      shade: object.shade ?? 0.8,
      gloss: object.lit ? LIT : (object.gloss ?? 0.3),
      texture: uvs && object.texture,
      wire: object.wire,
    };
    for (let t = 0; t < triangles.length; t += 3) {
      const A = triangles[t],
        B = triangles[t + 1],
        C = triangles[t + 2];
      if (c[A * CORNER + 2] && c[B * CORNER + 2] && c[C * CORNER + 2])
        this.raster(A * CORNER, B * CORNER, C * CORNER, paint);
      else this.clipped([A, B, C], count, camera, paint);
    }
  }

  /** Draws the part of a triangle that is in front of the camera: none, or one or two triangles. */
  private clipped(triangle: readonly number[], spare: number, camera: Eye, paint: Paint): void {
    const c = this.corners,
      seen = this.places,
      { focal, cx, cy } = camera,
      kept: number[] = [];
    let made = spare;
    triangle.forEach((from, i) => {
      const to = triangle[(i + 1) % 3],
        here = seen[from * 3 + 2],
        there = seen[to * 3 + 2];
      if (here >= NEAR) kept.push(from * CORNER);
      if (here >= NEAR === there >= NEAR) return;
      // the point where this side meets the near plane
      const k = (NEAR - here) / (there - here),
        o = made++ * CORNER,
        mix = (list: Float32Array, a: number, b: number) => list[a] + (list[b] - list[a]) * k,
        s = focal / NEAR;
      c[o] = cx + mix(seen, from * 3, to * 3) * s;
      c[o + 1] = cy - mix(seen, from * 3 + 1, to * 3 + 1) * s;
      c[o + 2] = 1 / NEAR;
      for (let n = 3; n < CORNER; n++) c[o + n] = mix(c, from * CORNER + n, to * CORNER + n);
      kept.push(o);
    });
    for (let i = 2; i < kept.length; i++) this.raster(kept[0], kept[i - 1], kept[i], paint);
  }

  /** Fills a triangle given by where its corners start in `corners`. */
  private raster(A: number, B: number, C: number, paint: Paint): void {
    const c = this.corners,
      { view, flip, shade, gloss, texture, wire } = paint,
      { w, h, depth, normal } = view,
      surfaces = view.shade.length > 0;
    let area = (c[B] - c[A]) * (c[C + 1] - c[A + 1]) - (c[B + 1] - c[A + 1]) * (c[C] - c[A]);
    // rows grow downwards, so what faces us has a negative area
    if (!area || (area * flip > 0 && !wire)) return;
    if (area < 0) {
      [B, C] = [C, B];
      area = -area;
    }
    const ax = c[A], ay = c[A + 1], bx = c[B], by = c[B + 1], ex = c[C], ey = c[C + 1]; // prettier-ignore
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, ex) - 0.5)),
      x1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, ex) - 0.5)),
      y0 = Math.max(0, Math.ceil(Math.min(ay, by, ey) - 0.5)),
      y1 = Math.min(h - 1, Math.floor(Math.max(ay, by, ey) - 0.5));
    // a weight over the length of its side is the distance from it
    const la = wire ? Math.hypot(ex - bx, ey - by) : 0,
      lb = wire ? Math.hypot(ax - ex, ay - ey) : 0,
      lc = wire ? Math.hypot(bx - ax, by - ay) : 0;
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5,
          wa = (ex - bx) * (py - by) - (ey - by) * (px - bx),
          wb = (ax - ex) * (py - ey) - (ay - ey) * (px - ex),
          wc = area - wa - wb;
        if (wa < 0 || wb < 0 || wc < 0) continue;
        if (wire && wa >= la && wb >= lb && wc >= lc) continue;
        // All vertex attributes share the same perspective weights.
        const ka = wa * c[A + 2],
          kb = wb * c[B + 2],
          kc = wc * c[C + 2],
          sum = ka + kb + kc,
          near = sum / area,
          i = y * w + x;
        if (near <= depth[i]) continue;
        depth[i] = near;
        if (!surfaces) continue;
        const nx = ka * c[A + 3] + kb * c[B + 3] + kc * c[C + 3],
          ny = ka * c[A + 4] + kb * c[B + 4] + kc * c[C + 4],
          nz = ka * c[A + 5] + kb * c[B + 5] + kc * c[C + 5],
          d = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        normal[i * 3] = nx / d;
        normal[i * 3 + 1] = ny / d;
        normal[i * 3 + 2] = nz / d;
        let value = (shade * (ka * c[A + 6] + kb * c[B + 6] + kc * c[C + 6])) / sum;
        if (texture) {
          value *= sample(
            texture,
            (ka * c[A + 7] + kb * c[B + 7] + kc * c[C + 7]) / sum,
            (ka * c[A + 8] + kb * c[B + 8] + kc * c[C + 8]) / sum,
          );
        }
        view.shade[i] = value;
        view.gloss[i] = gloss;
      }
    }
  }

  /** Worked out pixel by pixel: a ball made of triangles would show its corners. */
  private drawSphere(
    object: Common,
    radius: number,
    pattern: ((x: number, y: number, z: number) => number) | undefined,
    camera: Eye,
    view: View,
    mirror?: number,
  ): void {
    const { eye, right: r, up: u, ahead: a, focal, cx, cy } = camera,
      { w, h, depth, normal } = view,
      flip = mirror === undefined ? 1 : -1,
      at = object.at ?? ORIGIN,
      rise = mirror === undefined ? at[1] : 2 * mirror - at[1],
      surfaces = view.shade.length > 0;
    const ox = eye[0] - at[0],
      oy = eye[1] - rise,
      oz = eye[2] - at[2],
      inside = ox * ox + oy * oy + oz * oz - radius * radius,
      far = -(ox * a[0] + oy * a[1] + oz * a[2]);
    if (far + radius < NEAR) return;
    /** The pixels it covers along an axis, from the lines of sight that touch it: off the centre it stretches. */
    const span = (axis: Vector): [number, number] => {
      // When the sphere crosses the near plane its projected bounds may be unbounded.
      if (far - radius < NEAR) return [-Infinity, Infinity];
      const off = -(ox * axis[0] + oy * axis[1] + oz * axis[2]),
        edge = radius * Math.sqrt(off * off + far * far - radius * radius),
        k = focal / (far * far - radius * radius);
      return [(off * far - edge) * k, (off * far + edge) * k];
    };
    const [left, right] = span(r),
      [bottom, top] = span(u),
      y1 = Math.min(h - 1, Math.ceil(cy - bottom)),
      x0 = Math.max(0, Math.floor(cx + left)),
      x1 = Math.min(w - 1, Math.ceil(cx + right));
    for (let y = Math.max(0, Math.floor(cy - top)); y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const s = (x + 0.5 - cx) / focal,
          t = (cy - y - 0.5) / focal,
          dx = a[0] + r[0] * s + u[0] * t,
          dy = a[1] + r[1] * s + u[1] * t,
          dz = a[2] + r[2] * s + u[2] * t;
        const qa = dx * dx + dy * dy + dz * dz,
          qb = ox * dx + oy * dy + oz * dz,
          under = qb * qb - qa * inside;
        if (under < 0) continue;
        const k = (-qb - Math.sqrt(under)) / qa,
          i = y * w + x;
        if (k < NEAR || 1 / k <= depth[i]) continue;
        depth[i] = 1 / k;
        if (!surfaces) continue;
        const nx = (ox + dx * k) / radius,
          ny = (oy + dy * k) / radius,
          nz = (oz + dz * k) / radius;
        normal[i * 3] = nx;
        normal[i * 3 + 1] = ny;
        normal[i * 3 + 2] = nz;
        view.shade[i] = (object.shade ?? 1) * (pattern ? pattern(nx, ny * flip, nz) : 1);
        view.gloss[i] = object.lit ? LIT : (object.gloss ?? 0.8);
      }
  }
}
