import { clamp01 } from '../../shared/math.ts';
import type { PaintInfo } from '../../plugin/paint.ts';
import type { Surface } from '../../core/paint/surface.ts';
import { BowledElement } from '../base.ts';
import { meshOf, type Mesh } from './mesh.ts';
import { surfaceOf, type MeshName } from '../../registry/surfaces.ts';
import { EYE, Raster, type Shade } from './raster.ts';
import { between, matrix, spinBy, times, unit, type Quat, type Vec } from './quaternion.ts';

const REST: Quat = [0.2, 0.28, 0.04, 0.94];
const MORPH_MS = 900,
  SHOCK_MS = 1700;
/** Where the lamp rests when the pointer is away. */
const LAMP: Vec = [-0.55, -0.6, 0.75];
const MAX_ZOOM = 2.6;
/** Raster sizes move in steps, so that a turning object does not reallocate its buffers every frame. */
const STEP = 16;
/** Cells past the box before it counts as spilling, so that a turning rim does not flicker between the two. */
const SLACK = 2;

export interface PickDetail {
  /** Where the object was touched, in its own coordinates. */ point: Vec;
}

/**
 * `<bowled-model mesh="knot" shade="solid|chrome|xray|hatch|wire|dots" spin="0.4" label="…">`:
 * an object to hold. The point you grab stays under the pointer; let go and it keeps turning;
 * a tap sends a shock through the surface (and a `bowled:pick` event); pinch, or + and -, to
 * zoom; arrows to turn; double click, or Home, to put it back. `static` makes it a picture.
 * With `bleed` the box only sets the size at rest: zoomed, the object grows over the rest of the
 * display, up to covering it, and is painted above it while it spills. Pointers still have to
 * start on the box.
 */
export class BowledModel extends BowledElement {
  static override observedAttributes = ['mesh', 'shade', 'spin', 'zoom', 'static', 'bleed', 'cols', 'rows', 'label'];
  protected override defaultCols = 80;
  protected override defaultRows = 80;

  private raster = new Raster();
  private custom: Mesh | null = null;
  /** Built on first paint: a model that is never on screen costs nothing at startup. */
  private built: Mesh | null = null;
  private from: Mesh | null = null;
  private morphAt = 0;
  private turn: Quat = REST;
  private spinning: Vec = [0, 0, 0];
  private homing = false;
  private scale = 1;
  private wanted = 1;
  private lamp: Vec = [...LAMP];
  private shocks: { at: Vec; t: number }[] = [];
  private last = 0;
  private w = 1;
  private h = 1;
  // pointers on the object, in cells
  private hands = new Map<number, { x: number; y: number }>();
  private grab: { on: Vec; radius: number; turn: Quat } | null = null;
  private pinch: { gap: number; angle: number; scale: number; turn: Quat } | null = null;
  private hover: { x: number; y: number } | null = null;
  private tap: { x: number; y: number; t: number; far: boolean } | null = null;
  private moveAt = 0;
  private verts = new Float32Array(0);
  private normals = new Float32Array(0);
  private screen = new Float32Array(0);
  private turned = new Float32Array(0);
  private listening = false;
  /** Vertices and normals are those of this mesh, at rest. */
  private ready: Mesh | null = null;
  private cMesh: Mesh | null = null;
  private cKey = '';
  /** What the raster covers, in cells from the top left of the box. */
  private area = { x: 0, y: 0, w: 1, h: 1 };
  private maxZoom = MAX_ZOOM;
  private spilling = false;
  private solid: Uint8Array | undefined;

  get mesh(): MeshName {
    return this.getAttribute('mesh') ?? 'sphere';
  }
  set mesh(v: MeshName) {
    this.setAttr('mesh', v);
  }

  get shade(): Shade {
    return (this.getAttribute('shade') ?? 'solid') as Shade;
  }
  set shade(v: Shade) {
    this.setAttr('shade', v);
  }

  get spin(): number {
    return this.num('spin', 0);
  }
  set spin(v: number) {
    this.setAttr('spin', v);
  }

  get zoom(): number {
    return this.num('zoom', 1);
  }
  set zoom(v: number) {
    this.setAttr('zoom', v);
  }

  get static(): boolean {
    return this.hasAttribute('static');
  }
  set static(v: boolean) {
    this.setBool('static', v);
  }

  get bleed(): boolean {
    return this.hasAttribute('bleed');
  }
  set bleed(v: boolean) {
    this.setBool('bleed', v);
  }

  get bowledBleed(): boolean {
    return this.bleed && this.spilling;
  }

  /** A mesh of your own, instead of the `mesh` attribute: see `meshOf` and `voxels`. */
  get geometry(): Mesh | null {
    return this.custom;
  }
  set geometry(m: Mesh | null) {
    this.custom = m;
    this.reshape();
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.reshape();
    this.accessible();
    if (!this.listening) this.listen();
  }

  override attributeChangedCallback(name?: string): void {
    super.attributeChangedCallback(name);
    if (!this.isConnected) return;
    if (name === 'mesh') this.reshape();
    if (name === 'label' || name === 'static') this.accessible();
    if (name === 'zoom') this.wanted = this.num('zoom', 1);
    this.repaint();
  }

  /** Sends a shock through the surface from a point of it. */
  shock(point: Vec = this.facing()): void {
    this.shocks = [...this.shocks.slice(-3), { at: point, t: performance.now() }];
    this.dispatchEvent(new CustomEvent<PickDetail>('bowled:pick', { bubbles: true, detail: { point } }));
    this.repaint();
  }

  /** Turns it by a vector: direction is the axis, length the angle. */
  rotate(x: number, y: number, z = 0): void {
    this.homing = false;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) this.turn = unit(times(spinBy([x, y, z]), this.turn));
    else this.spinning = [this.spinning[0] + x * 3.2, this.spinning[1] + y * 3.2, this.spinning[2] + z * 3.2];
    this.repaint();
  }

  zoomBy(k: number): void {
    this.wanted = this.zoomed(this.wanted * k);
    this.repaint();
  }

  /** Back to the resting position. */
  reset(): void {
    this.homing = true;
    this.spinning = [0, 0, 0];
    this.wanted = this.num('zoom', 1);
    this.repaint();
  }

  private zoomed(k: number): number {
    return Math.min(this.maxZoom, Math.max(0.5, k));
  }

  private get fixed(): boolean {
    return this.hasAttribute('static');
  }

  private accessible(): void {
    const label = this.getAttribute('label');
    if (this.fixed) {
      this.removeAttribute('tabindex');
      this.removeAttribute('role');
      this.removeAttribute('aria-hidden');
      return this.applyLabel('img');
    }
    this.setAttribute('role', 'application');
    this.setAttribute('aria-roledescription', '3D');
    this.setAttribute('aria-label', label ?? this.getAttribute('mesh') ?? '3D');
    this.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown + - Enter Home');
    if (!this.hasAttribute('tabindex')) this.tabIndex = 0;
    this.style.touchAction ||= 'pan-y';
    this.style.cursor ||= 'grab';
  }

  private shape(): Mesh {
    return this.custom ?? meshOf(surfaceOf(this.mesh));
  }

  private reshape(): void {
    this.cKey = '';
    // nothing has been drawn yet, so there is no shape to travel from
    if (!this.built) return this.repaint();
    const next = this.shape();
    if (next === this.built) return;
    // a mesh edited live is simply replaced: there is nothing to travel through
    this.from = this.built.grid || next.grid ? this.built : null;
    this.built = next;
    this.morphAt = performance.now();
    this.repaint();
  }

  private cell(e: PointerEvent): { x: number; y: number } {
    const r = this.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * this.w, y: ((e.clientY - r.top) / r.height) * this.h };
  }

  /** Cells per object radius, at the distance of the centre. */
  private get reach(): number {
    return Math.min(this.w, this.h) * 0.43 * this.scale;
  }

  /** Where the ray through a cell meets the sphere of a radius, or passes closest to it. View space, y down, z to the eye. */
  private ray(x: number, y: number, radius: number): Vec {
    const k = this.reach * EYE,
      d = unit([(x - this.w / 2) / k, (y - this.h / 2) / k, -1]);
    const b = d[2] * EYE,
      c = EYE * EYE - radius * radius,
      q = b * b - c,
      t = q > 0 ? -b - Math.sqrt(q) : -b;
    return unit([d[0] * t, d[1] * t, EYE + d[2] * t]);
  }

  /** The point of the object under a cell, in view space. */
  private hit(x: number, y: number): Vec | null {
    const { ss, w, depth } = this.raster,
      a = this.area,
      X = Math.floor(x) - a.x,
      Y = Math.floor(y) - a.y;
    if (X < 0 || Y < 0 || X >= a.w || Y >= a.h) return null;
    const iz = depth[Math.floor((Y + 0.5) * ss) * w + Math.floor((X + 0.5) * ss)];
    if (!iz) return null;
    const far = 1 / iz,
      k = far / (this.reach * EYE);
    return [(x - this.w / 2) * k, (y - this.h / 2) * k, EYE - far];
  }

  /** View space to object space. */
  private own(v: Vec): Vec {
    const m = matrix(this.turn);
    return [
      m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
      m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
      m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
    ];
  }

  /** The point in the middle of what can be seen. */
  private facing(): Vec {
    return this.own(this.hit(this.w / 2, this.h / 2) ?? [0, 0, 0.7]);
  }

  private take(): void {
    const all = [...this.hands.values()];
    this.grab = this.pinch = null;
    if (all.length === 1) {
      const { x, y } = all[0],
        p = this.hit(x, y),
        radius = Math.max(0.3, p ? Math.hypot(...p) : 1);
      this.grab = { on: this.ray(x, y, radius), radius, turn: this.turn };
    } else if (all.length > 1) {
      const [a, b] = all;
      this.pinch = {
        gap: Math.hypot(b.x - a.x, b.y - a.y) || 1,
        angle: Math.atan2(b.y - a.y, b.x - a.x),
        scale: this.scale,
        turn: this.turn,
      };
    }
  }

  private listen(): void {
    this.listening = true;
    this.addEventListener('pointerdown', (e) => {
      if (this.fixed || e.button) return;
      const p = this.cell(e),
        now = performance.now();
      this.setPointerCapture(e.pointerId);
      this.hands.set(e.pointerId, p);
      this.tap = this.hands.size === 1 ? { ...p, t: now, far: false } : null;
      this.homing = false;
      this.spinning = [0, 0, 0];
      this.moveAt = now;
      this.style.cursor = 'grabbing';
      this.take();
      this.repaint();
    });
    this.addEventListener('pointermove', (e) => {
      if (this.fixed) return;
      const p = (this.hover = this.cell(e));
      if (this.hands.has(e.pointerId)) {
        this.hands.set(e.pointerId, p);
        if (this.tap && Math.hypot(p.x - this.tap.x, p.y - this.tap.y) > 2) this.tap.far = true;
        this.drag(p);
      }
      this.repaint();
    });
    const drop = (e: PointerEvent) => {
      if (!this.hands.delete(e.pointerId)) return;
      const now = performance.now(),
        { tap } = this;
      this.style.cursor = this.hands.size ? 'grabbing' : 'grab';
      // held still before letting go: it was put down, not thrown
      if (now - this.moveAt > 70) this.spinning = [0, 0, 0];
      if (tap && !tap.far && now - tap.t < 350 && e.type === 'pointerup') {
        const p = this.hit(tap.x, tap.y);
        if (p) this.shock(this.own(p));
      }
      this.tap = null;
      if (e.pointerType !== 'mouse') this.hover = null;
      this.take();
      this.repaint();
    };
    this.addEventListener('pointerup', drop);
    this.addEventListener('pointercancel', drop);
    this.addEventListener('pointerleave', () => {
      this.hover = null;
      this.repaint();
    });
    this.addEventListener('dblclick', () => !this.fixed && this.reset());
    this.addEventListener(
      'wheel',
      (e) => {
        // a plain wheel belongs to the page; a trackpad pinch arrives as ctrl + wheel
        if (this.fixed || !e.ctrlKey) return;
        e.preventDefault();
        this.zoomBy(Math.exp(-e.deltaY * 0.01));
      },
      { passive: false },
    );
    this.addEventListener('keydown', (e) => {
      if (this.fixed || e.altKey || e.ctrlKey || e.metaKey) return;
      const step = 0.35,
        act: Record<string, () => void> = {
          ArrowLeft: () => this.rotate(0, -step),
          ArrowRight: () => this.rotate(0, step),
          ArrowUp: () => this.rotate(step, 0),
          ArrowDown: () => this.rotate(-step, 0),
          '+': () => this.zoomBy(1.15),
          '=': () => this.zoomBy(1.15),
          '-': () => this.zoomBy(1 / 1.15),
          Enter: () => this.shock(),
          ' ': () => this.shock(),
          Home: () => this.reset(),
        };
      if (!act[e.key]) return;
      e.preventDefault();
      act[e.key]();
    });
  }

  private drag(p: { x: number; y: number }): void {
    const now = performance.now(),
      dt = Math.max(4, now - this.moveAt) / 1000,
      was = this.turn;
    if (this.grab) {
      const g = this.grab;
      this.turn = unit(times(between(g.on, this.ray(p.x, p.y, g.radius)), g.turn));
      // what it would keep doing if let go now
      const d = times(this.turn, [-was[0], -was[1], -was[2], was[3]]),
        s = d[3] < 0 ? -2 : 2;
      for (let i = 0; i < 3; i++) this.spinning[i] = this.spinning[i] * 0.55 + ((d[i] * s) / dt) * 0.45;
    } else if (this.pinch) {
      const [a, b] = [...this.hands.values()],
        k = this.pinch;
      this.scale = this.wanted = this.zoomed((k.scale * Math.hypot(b.x - a.x, b.y - a.y)) / k.gap);
      this.turn = unit(times(spinBy([0, 0, Math.atan2(b.y - a.y, b.x - a.x) - k.angle]), k.turn));
    }
    this.moveAt = now;
  }

  /** Advances the motion. Returns whether anything is still moving. */
  private advance(now: number, dt: number, still: boolean): boolean {
    const held = this.hands.size > 0,
      spin = still ? 0 : this.num('spin', 0);
    let moving = held;
    if (still) {
      this.spinning = [0, 0, 0];
      this.scale = this.wanted;
      this.shocks = [];
      this.from = null;
      if (this.homing) this.turn = REST;
      this.homing = false;
    } else if (this.homing) {
      const k = 1 - Math.exp(-dt / 0.13),
        q = this.turn,
        d = q[0] * REST[0] + q[1] * REST[1] + q[2] * REST[2] + q[3] * REST[3],
        s = d < 0 ? -1 : 1;
      this.turn = unit(q.map((v, i) => v + (REST[i] * s - v) * k) as Quat);
      this.homing = Math.abs(d) < 0.99999;
      moving = true;
    } else if (!held) {
      // inertia runs down to the idle spin
      const k = Math.exp(-dt / 0.75);
      for (let i = 0; i < 3; i++) this.spinning[i] = this.spinning[i] * k + (i === 1 ? spin : 0) * (1 - k);
      const speed = Math.hypot(...this.spinning);
      if (speed > 0.006) {
        this.turn = unit(times(spinBy(this.spinning.map((v) => v * dt) as Vec), this.turn));
        moving = true;
      } else this.spinning = [0, 0, 0];
    }
    if (Math.abs(this.wanted - this.scale) > 0.002) {
      this.scale += (this.wanted - this.scale) * (1 - Math.exp(-dt / 0.09));
      moving = true;
    } else this.scale = this.wanted;
    const p = this.hover,
      r = Math.min(this.w, this.h) * 0.5;
    const goal: Vec = p ? [(p.x - this.w / 2) / r, (p.y - this.h / 2) / r, 0.62] : LAMP;
    const k = still ? 1 : 1 - Math.exp(-dt / 0.09);
    let gap = 0;
    for (let i = 0; i < 3; i++) {
      this.lamp[i] += (goal[i] - this.lamp[i]) * k;
      gap += Math.abs(goal[i] - this.lamp[i]);
    }
    if (gap > 0.01) moving = true;
    this.shocks = this.shocks.filter((s) => now - s.t < SHOCK_MS);
    if (this.from && now - this.morphAt > MORPH_MS) this.from = null;
    return moving || this.shocks.length > 0 || !!this.from;
  }

  /** Vertices after morphing and shocks, and their normals. */
  private deform(now: number): { mesh: Mesh; size: number } {
    const { from } = this;
    let mesh = (this.built ??= this.shape()),
      size = 1,
      blend = 1;
    if (from) {
      const p = Math.min(1, (now - this.morphAt) / MORPH_MS);
      if (from.grid && mesh.grid && from.points.length === mesh.points.length) blend = p;
      else {
        // nothing in common: one shrinks away, the other grows
        size = Math.abs(1 - 2 * p) ** 0.7;
        if (p < 0.5) mesh = from;
      }
    }
    const src = mesh.points,
      n = src.length;
    if (this.verts.length !== n) {
      this.verts = new Float32Array(n);
      this.normals = new Float32Array(n);
      this.screen = new Float32Array(n);
      this.turned = new Float32Array(n);
    }
    const V = this.verts,
      rest = blend >= 1 && !this.shocks.length;
    if (rest && this.ready === mesh) return { mesh, size };
    this.ready = rest ? mesh : null;
    if (blend < 1 && from) {
      const [nu] = mesh.grid!,
        old = from.points;
      for (let o = 0, i = 0; o < n; o += 3, i++) {
        // the change sweeps along the surface
        const lag = ((i % nu) / (nu - 1)) * 0.45,
          q = clamp01((blend - lag) / 0.55),
          k = q * q * (3 - 2 * q);
        for (let c = 0; c < 3; c++) V[o + c] = old[o + c] + (src[o + c] - old[o + c]) * k;
      }
    } else V.set(src);
    this.orient(mesh);
    if (this.shocks.length) {
      const N = this.normals;
      for (let o = 0; o < n; o += 3) {
        let push = 0;
        for (const s of this.shocks) {
          const age = (now - s.t) / SHOCK_MS,
            d = Math.hypot(V[o] - s.at[0], V[o + 1] - s.at[1], V[o + 2] - s.at[2]),
            front = age * 2.9;
          const u = (d - front) * 3.4;
          push +=
            Math.cos(u * 2.6) * Math.exp(-u * u) * (1 - age) ** 2 * 0.15 -
            Math.exp(-d * d * 14) * Math.max(0, 1 - age * 4) * 0.12;
        }
        V[o] += N[o] * push;
        V[o + 1] += N[o + 1] * push;
        V[o + 2] += N[o + 2] * push;
      }
      this.orient(mesh);
    }
    return { mesh, size };
  }

  private orient(mesh: Mesh): void {
    const { verts: V, normals: N } = this,
      Q = mesh.quads;
    N.fill(0);
    for (let q = 0; q < Q.length; q += 4) {
      const a = Q[q] * 3,
        b = Q[q + 1] * 3,
        c = Q[q + 2] * 3,
        d = Q[q + 3] * 3;
      const ux = V[c] - V[a],
        uy = V[c + 1] - V[a + 1],
        uz = V[c + 2] - V[a + 2],
        vx = V[d] - V[b],
        vy = V[d + 1] - V[b + 1],
        vz = V[d + 2] - V[b + 2];
      const x = uy * vz - uz * vy,
        y = uz * vx - ux * vz,
        z = ux * vy - uy * vx;
      N[a] += x;
      N[a + 1] += y;
      N[a + 2] += z;
      N[b] += x;
      N[b + 1] += y;
      N[b + 2] += z;
      N[c] += x;
      N[c + 1] += y;
      N[c + 2] += z;
      N[d] += x;
      N[d + 1] += y;
      N[d + 2] += z;
    }
    if (mesh.grid) this.weld(mesh.grid);
    for (let o = 0; o < N.length; o += 3) {
      const l = Math.sqrt(N[o] * N[o] + N[o + 1] * N[o + 1] + N[o + 2] * N[o + 2]) || 1;
      N[o] /= l;
      N[o + 1] /= l;
      N[o + 2] /= l;
    }
  }

  /** Vertices that meet along a seam share their normal. */
  private weld([nu, nv]: [number, number]): void {
    const { verts: V, normals: N } = this;
    const join = (a: number, b: number) => {
      a *= 3;
      b *= 3;
      if (Math.abs(V[a] - V[b]) + Math.abs(V[a + 1] - V[b + 1]) + Math.abs(V[a + 2] - V[b + 2]) > 1e-3) return;
      const s = N[a] * N[b] + N[a + 1] * N[b + 1] + N[a + 2] * N[b + 2] < 0 ? -1 : 1;
      for (let c = 0; c < 3; c++) {
        const sum = N[a + c] + N[b + c] * s;
        N[a + c] = sum;
        N[b + c] = sum * s;
      }
    };
    for (let j = 0; j < nv; j++) join(j * nu, j * nu + nu - 1);
    for (let i = 0; i < nu; i++) join(i, (nv - 1) * nu + i);
  }

  paint(s: Surface, { w, h, ink }: PaintInfo): void {
    const now = performance.now(),
      dt = Math.min(50, now - this.last) / 1000,
      shade = (this.getAttribute('shade') ?? 'solid') as Shade;
    this.last = now;
    this.w = w;
    this.h = h;
    // enough for the radius to reach across the whole display from any place on it
    this.maxZoom = this.bleed ? Math.max(MAX_ZOOM, Math.hypot(s.w, s.h) / (Math.min(w, h) * 0.43)) : MAX_ZOOM;
    // a surface registered or replaced since the last frame
    if (this.built && this.shape() !== this.built) this.reshape();
    const moving = this.advance(now, dt, s.still);
    const { mesh, size } = this.deform(now),
      { verts: V, normals: N, screen: P, turned: T, raster: r } = this;
    const inkByte = ink & 255,
      cacheable = !this.from && !this.shocks.length && size === 1;
    const bleed = this.bleed;
    // where the box sits matters only when the object can leave it
    const c = s.clip;
    const place = bleed ? `${s.ox},${s.oy},${c.x0},${c.y0},${c.x1},${c.y1}` : '';
    const key = cacheable ? `${w},${h},${shade},${inkByte},${this.scale},${this.turn},${this.lamp},${place}` : '';
    if (!moving && cacheable && this.cMesh === mesh && this.cKey === key) {
      const a = this.area,
        l = r.lit;
      s.cover(a.x + l.x, a.y + l.y, l.w, l.h, r.light, this.solid);
      return;
    }
    const lines = shade === 'wire' || shade === 'dots';
    const m = matrix(this.turn),
      k = this.reach * EYE,
      cx = w / 2,
      cy = h / 2;
    let x0 = 0,
      y0 = 0,
      x1 = w,
      y1 = h;
    for (let o = 0; o < V.length; o += 3) {
      const x = V[o] * size,
        y = V[o + 1] * size,
        z = V[o + 2] * size,
        nx = N[o],
        ny = N[o + 1],
        nz = N[o + 2];
      const iz = 1 / (EYE - (m[6] * x + m[7] * y + m[8] * z));
      P[o] = cx + (m[0] * x + m[1] * y + m[2] * z) * iz * k;
      P[o + 1] = cy + (m[3] * x + m[4] * y + m[5] * z) * iz * k;
      P[o + 2] = iz;
      T[o] = m[0] * nx + m[1] * ny + m[2] * nz;
      T[o + 1] = m[3] * nx + m[4] * ny + m[5] * nz;
      T[o + 2] = m[6] * nx + m[7] * ny + m[8] * nz;
      if (!bleed) continue;
      if (P[o] < x0) x0 = P[o];
      if (P[o] > x1) x1 = P[o];
      if (P[o + 1] < y0) y0 = P[o + 1];
      if (P[o + 1] > y1) y1 = P[o + 1];
    }
    const over = Math.max(-x0, -y0, x1 - w, y1 - h),
      spilling = bleed && (this.spilling ? over > 0 : over > SLACK);
    if (spilling !== this.spilling) {
      this.spilling = spilling;
      this.dispatchEvent(new CustomEvent('bowled:layout', { bubbles: true }));
    }
    if (bleed) {
      // only as much of the display as the object covers: all of it is up to a million dots
      x0 = Math.max(Math.floor(x0 / STEP) * STEP, Math.min(0, c.x0 - s.ox));
      y0 = Math.max(Math.floor(y0 / STEP) * STEP, Math.min(0, c.y0 - s.oy));
      x1 = Math.min(x1 > w ? Math.ceil(x1 / STEP) * STEP : w, Math.max(w, c.x1 - s.ox));
      y1 = Math.min(y1 > h ? Math.ceil(y1 / STEP) * STEP : h, Math.max(h, c.y1 - s.oy));
    }
    const a = (this.area = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    r.resize(a.w, a.h, lines || shade === 'hatch' || a.w * a.h > 40000 ? 1 : 2);
    r.relight(shade, ...this.lamp);
    r.clear();
    for (let o = 0; o < V.length; o += 3) {
      P[o] = (P[o] - a.x) * r.ss;
      P[o + 1] = (P[o + 1] - a.y) * r.ss;
    }
    // halfway through a morph there is no saying which way is out
    r.fill(P, T, mesh.quads, shade, shade === 'xray', this.from || shade === 'xray' ? 0 : mesh.side);
    if (lines) this.strokes(mesh, shade);
    const light = r.resolve(shade, inkByte / 255);
    // over other content, what is behind a solid must not show through its shadows
    this.solid = spilling && !lines ? r.silhouette() : undefined;
    const l = r.lit;
    s.cover(a.x + l.x, a.y + l.y, l.w, l.h, light, this.solid);
    this.cMesh = mesh;
    this.cKey = key;
    if (moving) s.again(0);
  }

  private strokes({ grid, quads, points }: Mesh, shade: Shade): void {
    const { screen: P, turned: T, raster: r } = this;
    if (!grid) {
      if (shade === 'wire')
        for (let q = 0; q < quads.length; q += 4)
          for (let i = 0; i < 4; i++) r.line(P, quads[q + i], quads[q + ((i + 1) & 3)], 1);
      else for (let i = 0; i < points.length / 3; i++) r.point(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], 1);
      return;
    }
    const [nu, nv] = grid;
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = j * nu + i;
        if (shade === 'dots') {
          // closer to the rim, closer together: thin them out by depth instead of drawing a solid edge
          if (((i + (j & 1)) & 1) === 0)
            r.point(P[a * 3], P[a * 3 + 1], P[a * 3 + 2], 0.35 + 0.65 * Math.abs(T[a * 3 + 2]));
          continue;
        }
        if (j % 4 === 0 && i < nu - 1) r.line(P, a, a + 1, 1);
        if (i % 6 === 0 && j < nv - 1) r.line(P, a, a + nu, 1);
      }
  }
}
