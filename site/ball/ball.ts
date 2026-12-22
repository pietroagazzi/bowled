import type { Surface } from '../../src/index.ts';
import { Sheet } from './sheet.ts';
import { shadow, Sphere } from './sphere.ts';
import { calm, oled } from '../ui/panel.ts';
import { askTilt, watchTilt } from './tilt.ts';

/** Cells per second. */
const TOP_SPEED = 640;
/** Cells per second squared. A ball that slides is slowed much more than one that rolls. */
const SLIDE = 330;
const ROLL = 85;
/** Cells per second squared, with the device leaning all the way. */
const LEAN = 600;
/** What is left of the speed after hitting the edge of the screen. */
const BOUNCE = 0.62;

interface Point {
  x: number;
  y: number;
}
/** A place on screen, in cells, that takes the ball over and draws it itself. */
export interface Dock extends Point {
  r: number;
  /** Out of sight, as at the bottom of a pit. */
  gone?: boolean;
  /** Rows from this one down hide it. */
  cut?: number;
}

/**
 * A bowling ball that rolls on a sheet laid over the screen, which the page scrolls under. It has a mass:
 * it slides before it rolls, keeps its spin when it hits an edge, and bends what is under its weight.
 */
export class Ball {
  /** Asked on every frame for a place that wants the ball. */
  dock: () => Dock | null = () => null;
  /** The dock has it: nothing is drawn here. */
  docked = false;
  /** Places to show it at when it must not move, in page cells. */
  homes: Point[] = [];
  readonly sphere = new Sphere();
  readonly tilt = watchTilt();
  private sheet = new Sheet();
  // centre, in cells from the top left of the screen, and speed in cells per second
  private x = -80;
  private y = 0;
  private vx = 0;
  private vy = 0;
  /** The speed its surface turns at. It rolls when this is the same as its speed, and slides until then. */
  private wx = 0;
  private wy = 0;
  private free = false;
  private stopped = -Infinity;
  /** Where the hand is, and where it holds the ball from the centre. */
  private held: (Point & { dx: number; dy: number; id: number }) | null = null;
  /** The speed a moment ago: a throw that curves gives the ball a side spin. */
  private past: Point = { x: 0, y: 0 };
  private placed = false;
  private last = 0;
  private lastTouched = 0;
  private r = 0;
  private w = 0;
  private h = 0;

  constructor() {
    addEventListener('pointermove', (e) => this.move(e), { passive: true });
    addEventListener('pointerdown', (e) => this.grab(e), { capture: true });
    for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, (e) => this.release(e));
    // a finger on the ball carries it, instead of scrolling the page
    addEventListener(
      'touchstart',
      (e) => {
        const [t] = e.changedTouches;
        if (!this.off && this.over(t, 6) && e.cancelable) e.preventDefault();
      },
      { passive: false },
    );
    setInterval(() => {
      const idle = performance.now() - this.lastTouched > 11000;
      if (idle && !document.hidden && scrollY < innerHeight / 3)
        this.launch(this.x > this.w / 2 ? -1 : 1, -0.16, TOP_SPEED * 0.6);
    }, 3000);
  }

  /** Throws it along a direction. */
  launch(x: number, y: number, speed = TOP_SPEED): void {
    if (this.off) return;
    const l = Math.hypot(x, y) || 1;
    this.vx = (x / l) * speed;
    this.vy = (y / l) * speed;
    this.loose();
  }

  /** Sends a wave through the page from a point on screen, in cells. */
  shock(x: number, y: number, force: number): void {
    if (!this.off) this.sheet.strike(x, y, 16, -force);
  }

  private loose(): void {
    this.free = true;
    this.lastTouched = performance.now();
  }

  private cell(e: { clientX: number; clientY: number }): Point {
    const p = oled.pitch;
    return { x: e.clientX / p, y: e.clientY / p };
  }

  /** `spare` widens it, for a finger. */
  private over(e: { clientX: number; clientY: number }, spare = 0): boolean {
    const c = this.cell(e);
    return !this.docked && Math.hypot(c.x - this.x, c.y - this.y) < this.r + spare;
  }

  private get off(): boolean {
    return calm.matches;
  }

  private move(e: PointerEvent): void {
    if (this.off) return;
    const touch = e.pointerType === 'touch',
      held = this.held?.id === e.pointerId ? this.held : null;
    // a finger that scrolls the page is not on the ball
    if (touch && !held) return;
    // a context menu can swallow the end of a press
    if (held && !(e.buttons & 1)) this.release(e);
    else if (held) Object.assign(held, this.cell(e));
    if (!touch) document.documentElement.classList.toggle('grab', !!this.held || this.over(e));
  }

  private grab(e: PointerEvent): void {
    const spare = e.pointerType === 'touch' ? 6 : 0;
    if (this.off || e.button || this.held || !this.over(e, spare)) return;
    e.stopPropagation();
    const c = this.cell(e);
    this.held = { ...c, dx: this.x - c.x, dy: this.y - c.y, id: e.pointerId };
    this.free = false;
    this.lastTouched = performance.now();
  }

  private release(e: PointerEvent): void {
    const { held } = this;
    if (held?.id !== e.pointerId) return;
    this.held = null;
    askTilt();
    this.wx = this.vx + (this.vx - this.past.x) * 0.9;
    this.wy = this.vy + (this.vy - this.past.y) * 0.9;
    this.loose();
    // the click that follows belongs to the throw
    const stop = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
    };
    addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => removeEventListener('click', stop, { capture: true }));
  }

  /** The resting place closest to the middle of the screen, when the page is at row `gy`. */
  private home(gy: number): Point {
    let best = { x: this.w / 2, y: this.h / 2 },
      least = Infinity;
    for (const { x, y } of this.homes) {
      const gap = Math.abs(y - gy - this.h / 2);
      if (gap < least) {
        least = gap;
        best = { x, y: y - gy };
      }
    }
    return best;
  }

  /** Bends what is on the panel, then draws itself over it. `gy` is the row of the page at the top of the screen. */
  draw(s: Surface, gy: number): void {
    const { width: w, height: h } = s,
      still = calm.matches,
      now = performance.now(),
      dt = Math.min(0.034, (now - this.last) / 1000);
    this.last = now;
    this.w = w;
    this.h = h;
    const dock = this.dock(),
      goal = dock?.r ?? Math.round(Math.max(13, Math.min(w, h) * 0.085));
    this.r = this.r && !still ? this.r + (goal - this.r) * (1 - Math.exp(-dt * 7)) : goal;
    if (Math.abs(goal - this.r) < 0.2) this.r = goal;
    if (still) {
      this.docked = !!dock;
      ({ x: this.x, y: this.y } = dock ?? this.home(gy));
      if (!dock?.gone) this.paint(s, dock?.cut);
      return;
    }
    this.sheet.fit(w, h);
    if (dock && (this.docked || this.arrived(dock))) {
      this.docked = true;
      this.x = dock.x;
      this.y = dock.y;
      this.r = dock.r;
      this.vx = this.vy = this.wx = this.wy = 0;
      this.free = false;
      this.held = null;
      this.stopped = now;
    } else {
      this.docked = false;
      if (!this.placed) {
        this.placed = true;
        this.y = h * (w >= 250 ? 0.17 : 0.3);
        // waits for the panel to switch on
        setTimeout(() => this.launch(1, 0.16, TOP_SPEED * 0.8), 1300);
      }
      if (this.roll(dock, now, dt) || goal !== this.r) this.sheet.press(this.x, this.y, this.r * 1.05, this.r * 0.42);
    }
    this.sheet.advance(dt);
    this.sheet.bend(s);
    if (!this.docked || !dock?.gone) this.paint(s, this.docked ? dock?.cut : undefined);
  }

  private arrived(dock: Dock): boolean {
    return Math.hypot(dock.x - this.x, dock.y - this.y) < 2 && Math.abs(dock.r - this.r) < 1;
  }

  /** Moves it one step, towards `call` if something wants it there. Returns whether it is on the move. */
  private roll(call: Point | null, now: number, dt: number): boolean {
    const { r, w, h } = this;
    // what calls it takes it even as it rolls; left halfway there, it rolls on by itself until it stops
    if (call) this.free = false;
    else if (!this.held && (this.vx || this.vy)) this.free = true;
    // a lean too slight to overcome the friction leaves the ball where it is
    const leaning = !call && !this.held && Math.hypot(this.tilt.x, this.tilt.y) * LEAN > ROLL;
    if (leaning) {
      this.vx += this.tilt.x * LEAN * dt;
      this.vy += this.tilt.y * LEAN * dt;
      this.wx += this.tilt.x * LEAN * dt;
      this.wy += this.tilt.y * LEAN * dt;
      this.loose();
    }
    if (this.free) this.edges();

    let moving = this.free;
    if (this.held) {
      moving = true;
      // the hand pulls with a limited force, so the ball lags behind it as a heavy one does
      const { held } = this;
      this.vx += ((held.x + held.dx - this.x) * 130 - this.vx * 20) * dt;
      this.vy += ((held.y + held.dy - this.y) * 130 - this.vy * 20) * dt;
      this.wx = this.vx;
      this.wy = this.vy;
      const k = 1 - Math.exp(-dt * 9);
      this.past.x += (this.vx - this.past.x) * k;
      this.past.y += (this.vy - this.past.y) * k;
    } else if (this.free) {
      const speed = Math.hypot(this.vx, this.vy);
      if (!leaning && speed < 5 && Math.hypot(this.wx, this.wy) < 5) {
        this.vx = this.vy = this.wx = this.wy = 0;
        this.free = false;
        this.stopped = now;
      } else {
        const brake = Math.max(0, 1 - (ROLL * dt) / (speed || 1));
        this.vx *= brake;
        this.vy *= brake;
        this.grip(dt);
      }
    } else if (call) {
      // as if the sheet were tilted towards the place: it gathers speed, then brakes in time to stop there
      moving = true;
      const force = 900,
        gap = Math.hypot(call.x - this.x, call.y - this.y),
        want = Math.min(700, Math.sqrt(1.3 * force * gap)),
        ax = gap ? ((call.x - this.x) / gap) * want - this.vx : -this.vx,
        ay = gap ? ((call.y - this.y) / gap) * want - this.vy : -this.vy,
        need = Math.hypot(ax, ay) || 1,
        k = Math.min(1, (force * dt) / need);
      if (gap < 1.2 && Math.hypot(this.vx, this.vy) < 30) {
        this.x = call.x;
        this.y = call.y;
        this.vx = this.vy = this.wx = this.wy = 0;
      } else {
        this.vx += ax * k;
        this.vy += ay * k;
        this.wx = this.vx;
        this.wy = this.vy;
      }
    } else if (this.stopped > -Infinity) {
      // the screen may have shrunk around it; before it first stops it is still on its way in
      this.x = Math.max(r, Math.min(w - r, this.x));
      this.y = Math.max(r, Math.min(h - r, this.y));
    }
    const speed = Math.hypot(this.vx, this.vy),
      most = TOP_SPEED * 1.4;
    if (speed > most) {
      this.vx *= most / speed;
      this.vy *= most / speed;
    }
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    const turned = Math.hypot(this.wx, this.wy);
    if (turned > 0.1) this.sphere.roll((this.wx * dt) / r, (this.wy * dt) / r);
    return moving;
  }

  /** Friction under a ball that slides takes from its speed and gives to its spin, until the two match. */
  private grip(dt: number): void {
    const sx = this.vx - this.wx,
      sy = this.vy - this.wy,
      slip = Math.hypot(sx, sy);
    if (slip < 0.01) return;
    // 1 + 5/2: the inertia of a full sphere
    const j = Math.min(SLIDE * dt, slip / 3.5) / slip;
    this.vx -= sx * j;
    this.vy -= sy * j;
    this.wx += sx * j * 2.5;
    this.wy += sy * j * 2.5;
  }

  /** The edges of the screen are cushions. */
  private edges(): void {
    const { r, w, h } = this;
    let hit = 0;
    if ((this.x < r && this.vx < 0) || (this.x > w - r && this.vx > 0)) {
      hit = Math.abs(this.vx);
      this.vx *= -BOUNCE;
      this.x = Math.max(r, Math.min(w - r, this.x));
    }
    const up = this.y < r;
    if ((up && this.vy < 0) || (this.y > h - r && this.vy > 0)) {
      hit = Math.max(hit, Math.abs(this.vy));
      this.vy *= -BOUNCE;
      this.y = up ? r : h - r;
    }
    if (hit > 60) this.sheet.strike(this.x, this.y, r * 1.6, -hit * 1.1);
  }

  private paint({ buffer, width, height }: Surface, cut = height): void {
    const { x, y } = this,
      seen = { buffer, width, height: Math.max(0, Math.min(height, Math.round(cut))) } as Surface;
    shadow(seen, x + this.r * 0.24, y + this.r * 0.3, this.r * 1.22);
    this.sphere.paint(seen, x, y, this.r);
  }
}
