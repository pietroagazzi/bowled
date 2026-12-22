import { combine, rotate, Space, type Mesh, type Vector } from '../../src/space/index.ts';
import type { Drag, Zone } from '../../src/interact/index.ts';
import { chrome } from './chrome.ts';
import { knot } from './shapes.ts';
import { calm, oled } from '../ui/panel.ts';

/** About how far the knot reaches from its middle: waves are measured against it. */
const RADIUS = 57;
/** Seconds a wave takes to die out. */
const SHOCK = 1.7;

/** A chrome knot that turns as the page goes by, and can be turned by hand. */
export class Figure {
  readonly box = { x: 0, y: 0, size: 0 };
  /** What to hold it by, for the scene to place. */
  readonly handle: Zone = { x: 0, y: 0, w: 0, h: 0, round: true, pans: true, drag: (_, e) => this.grab(e) };
  private space = new Space();
  private turn = rotate([1, 0.4, 0], 0.5);
  private spin = { x: calm.matches ? 0 : 0.4, y: 0 };
  private held = false;
  private drawn = '';
  private rest = knot(46, 11);
  /** What is drawn: the knot at rest, pushed about by the waves on it. */
  private mesh: Mesh = {
    ...this.rest,
    points: this.rest.points.slice(),
    normals: this.rest.normals.slice(),
    uvs: new Float32Array(this.rest.shades.length * 2),
  };
  /** For each corner, the first one at the same place: the seams of the tube share a normal. */
  private twin = twins(this.rest.points);
  private shocks: { at: Vector; age: number }[] = [];
  /** The row of the panel that the box is placed from. */
  private top = 0;

  constructor() {
    this.space.camera.look([0, 0, 210], [0, 0, 0], { zoom: 1.85 });
  }

  place(x: number, y: number, size: number): void {
    Object.assign(this.box, { x: Math.round(x), y: Math.round(y), size: Math.round(size) });
    this.space.resize(size, size);
    this.drawn = '';
  }

  private grab(e: PointerEvent): Drag {
    const p = oled.pitch;
    let last = { x: e.clientX, y: e.clientY, t: e.timeStamp },
      far = 0;
    this.held = true;
    this.spin = { x: 0, y: 0 };
    return {
      move: (_, e) => {
        const dx = (e.clientX - last.x) / 180,
          dy = (e.clientY - last.y) / 180,
          dt = Math.max(1, e.timeStamp - last.t) / 1000;
        far += Math.hypot(e.clientX - last.x, e.clientY - last.y);
        this.rotate(dx, dy);
        this.spin = { x: this.spin.x * 0.5 + (dx / dt) * 0.5, y: this.spin.y * 0.5 + (dy / dt) * 0.5 };
        last = { x: e.clientX, y: e.clientY, t: e.timeStamp };
      },
      end: (_, e) => {
        this.held = false;
        if (e.timeStamp - last.t > 80) this.spin = { x: 0, y: 0 };
        // a press that does not turn it sends a wave through it
        if (e.type === 'pointerup' && far < 5)
          this.strike(e.clientX / p - this.box.x, e.clientY / p - this.top - this.box.y);
      },
    };
  }

  /** `x` turns it to the right, `y` towards us. */
  rotate(x: number, y: number): void {
    this.turn = combine(combine(rotate([0, 1, 0], x), rotate([1, 0, 0], y)), this.turn);
  }

  private step(dt: number): void {
    if (this.held) return;
    const { spin } = this,
      drift = calm.matches ? 0 : 0.4,
      k = 1 - Math.exp(-dt * 1.1);
    if (spin.x || spin.y) this.rotate(spin.x * dt, spin.y * dt);
    spin.x += ((spin.x < 0 ? -drift : drift) - spin.x) * k;
    spin.y -= spin.y * k;
    if (!drift && Math.hypot(spin.x, spin.y) < 0.01) spin.x = spin.y = 0;
  }

  /** Starts a wave where the knot shows at a pixel of its box, if it shows there. */
  private strike(x: number, y: number): void {
    if (calm.matches) return;
    const { turn: m, mesh, rest, space } = this,
      near = space.width * 0.03,
      p = mesh.points;
    let hit = -1,
      least = Infinity;
    for (let i = 0; i < p.length; i += 3) {
      const [col, row, far] = space.camera.project(
        m[0] * p[i] + m[1] * p[i + 1] + m[2] * p[i + 2],
        m[3] * p[i] + m[4] * p[i + 1] + m[5] * p[i + 2],
        m[6] * p[i] + m[7] * p[i + 1] + m[8] * p[i + 2],
      );
      if (far < least && Math.hypot(col - x, row - y) < near) [hit, least] = [i, far];
    }
    if (hit < 0) return;
    const at: Vector = [rest.points[hit], rest.points[hit + 1], rest.points[hit + 2]];
    this.shocks = [...this.shocks.slice(-3), { at, age: 0 }];
  }

  /** Dents the knot where it was struck, then sends a ring outwards from there. */
  private ripple(dt: number): void {
    for (const shock of this.shocks) shock.age += dt;
    this.shocks = this.shocks.filter((shock) => shock.age < SHOCK);
    const { points, normals } = this.mesh,
      from = this.rest.points,
      out = this.rest.normals;
    for (let o = 0; o < from.length; o += 3) {
      let push = 0;
      for (const { at, age } of this.shocks) {
        const t = age / SHOCK,
          d = Math.hypot(from[o] - at[0], from[o + 1] - at[1], from[o + 2] - at[2]) / RADIUS,
          u = (d - t * 2.9) * 3.4;
        push +=
          Math.cos(u * 2.6) * Math.exp(-u * u) * (1 - t) ** 2 * 0.15 -
          Math.exp(-d * d * 14) * Math.max(0, 1 - t * 4) * 0.12;
      }
      for (let c = 0; c < 3; c++) points[o + c] = from[o + c] + out[o + c] * push * RADIUS;
    }
    if (this.shocks.length) orient(this.mesh, this.twin);
    else normals.set(out);
  }

  /** Points every corner to the part of the chrome that its normal mirrors. */
  private mirror(): void {
    const { turn: m, mesh } = this,
      n = mesh.normals,
      uvs = mesh.uvs!;
    for (let i = 0, k = 0; i < n.length; i += 3, k += 2) {
      const x = m[0] * n[i] + m[1] * n[i + 1] + m[2] * n[i + 2],
        y = m[3] * n[i] + m[4] * n[i + 1] + m[5] * n[i + 2];
      // a whole 1 would wrap around to the other side
      uvs[k] = Math.max(0, Math.min(0.999, 0.5 + x / 2));
      uvs[k + 1] = Math.max(0, Math.min(0.999, 0.5 - y / 2));
    }
  }

  /** `top` is the row of the panel that the box is placed from. */
  draw(dt: number, top: number): void {
    this.top = top;
    this.step(dt);
    const moving = this.shocks.length > 0;
    if (moving) this.ripple(dt);
    const { box, space, turn, mesh } = this,
      state = `${turn}`;
    if (moving || state !== this.drawn) {
      this.drawn = state;
      this.mirror();
      // the chrome already holds its light
      space.objects = [{ mesh, rotation: turn, texture: chrome, shade: 1, lit: true }];
      space.render();
    }
    oled.drawPixels(box.x, box.y, box.size, box.size, space.light);
  }
}

function twins(points: Float32Array): Uint32Array {
  const first = new Map<string, number>();
  return Uint32Array.from({ length: points.length / 3 }, (_, i) => {
    const key = `${points.subarray(i * 3, i * 3 + 3).map((v) => Math.round(v * 100))}`;
    if (!first.has(key)) first.set(key, i);
    return first.get(key)!;
  });
}

/** Works out the normals again from the triangles, after the corners have moved. */
function orient({ points: p, normals: n, triangles }: Mesh, twin: Uint32Array): void {
  n.fill(0);
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t] * 3,
      b = triangles[t + 1] * 3,
      c = triangles[t + 2] * 3,
      ux = p[b] - p[a],
      uy = p[b + 1] - p[a + 1],
      uz = p[b + 2] - p[a + 2],
      vx = p[c] - p[a],
      vy = p[c + 1] - p[a + 1],
      vz = p[c + 2] - p[a + 2],
      x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const o = twin[triangles[t + k]] * 3;
      n[o] += x;
      n[o + 1] += y;
      n[o + 2] += z;
    }
  }
  for (let i = 0; i < twin.length; i++) {
    const o = i * 3,
      w = twin[i] * 3;
    // a twin comes before its copies, so it is already of length 1 when they take it
    const l = w === o ? Math.hypot(n[o], n[o + 1], n[o + 2]) || 1 : 1;
    for (let c = 0; c < 3; c++) n[o + c] = n[w + c] / l;
  }
}
