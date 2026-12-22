import { gray, INVERSE } from '../../src/index.ts';
import { Lamp, Space, type SpaceObject, type Vector } from '../../src/space/index.ts';
import type { Drag, Zone } from '../../src/interact/index.ts';
import { pinned } from '../../src/scroll/index.ts';
import type { Ball, Dock } from '../ball/ball.ts';
import { smooth } from '../ui/math.ts';
import { calm, isWide, margin, oled, Scene } from '../ui/panel.ts';
import { drawGiant, giant, textWidth, write } from '../ui/text.ts';
import { CHANGE, DROP, fall, floor, FOUL, landing, LENGTH, pose, READY, RESET } from './alley.ts';
import { BALL, EDGE, HALF, Lane, PIT } from './lane.ts';
import { askTilt } from '../ball/tilt.ts';

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * A bowling lane that opens as the page scrolls. It starts as the page is, seen from right above, with the
 * ball on it; then the boards run out, the view tilts down behind the ball and the pins land.
 */
export class Game extends Scene {
  private heading = 'Swipe the ball up the lane.';
  /** The ball, to be thrown. */
  private handle: Zone = { x: 0, y: 0, w: 0, h: 0, round: true, hidden: true, drag: (_, e) => this.grab(e) };
  override readonly targets = [this.handle];
  private lane = new Lane(LENGTH);
  private roller: Ball;
  private space = new Space();
  private lamp = new Lamp({ from: [-75, 120, 95], to: [0, 0, 70], reach: 120 });
  /** Throws at the rack that stands. */
  private thrown = 0;
  /** How far down a new rack is, from 0 to 1. */
  private racked = 1;
  /** A hand has the ball, so the lean of the device leaves it alone. */
  private held = false;
  /** Where the ball was when it last turned. */
  private turned = { x: 0, y: LENGTH };
  /** Seconds left before the next throw. */
  private pause = 0;
  private changed = true;
  private flash = 0;
  /** The word across the screen, and how much of it shows. */
  private call = { text: '', shown: 0 };
  /** How far the camera has followed the ball. */
  private dolly = 0;
  private progress = -1;
  private stale = true;
  private view = {
    w: 0, h: 0, focal: 1, textW: 0, size: 2, handleY: 0,
  }; // prettier-ignore

  constructor(ball: Ball) {
    super();
    this.roller = ball;
    ball.dock = () => this.dock();
    this.space.floor = {
      polish: 0.3,
      shade: (x, z) => floor(x, z, this.progress),
    };
    this.space.lamps = [this.lamp];
  }

  /** Row to show the lane from, once it is open. */
  get entry(): number {
    return this.top + (calm.matches ? 0 : this.view.h * 2.7);
  }

  /** Where a point of the screen falls on the lane, at the height of the middle of the ball. */
  private unproject(px: number, py: number): { x: number; y: number } {
    const { camera } = this.space;
    let far = EDGE,
      near = LENGTH + 25;
    for (let i = 0; i < 20; i++) {
      const z = (far + near) / 2;
      if (camera.project(0, BALL, z)[1] < py) far = z;
      else near = z;
    }
    const [middle] = camera.project(0, BALL, far);
    return { x: (px - middle) / (camera.project(1, BALL, far)[0] - middle), y: far };
  }

  /** The ball goes where the thumb takes it, and on the way it was going when let go. A plain press throws it straight. */
  private grab(from: PointerEvent): Drag {
    if (this.lane.rolling || this.pause > 0 || this.progress < READY || !this.roller.docked) return {};
    this.held = true;
    const [bx, by] = this.space.camera.project(this.lane.ball.x, BALL, LENGTH),
      at = (e: PointerEvent) =>
        this.unproject(bx + (e.clientX - from.clientX) / oled.pitch, by + (e.clientY - from.clientY) / oled.pitch);
    const path = [{ ...at(from), t: from.timeStamp }];
    let moved = 0,
      done = false;
    const carry = (e: PointerEvent) => {
      const p = at(e),
        last = path[path.length - 1];
      moved = Math.max(moved, Math.hypot(e.clientX - from.clientX, e.clientY - from.clientY) / oled.pitch);
      // a hand that stays still adds nothing, so that it shows as stopped
      if (Math.hypot(p.x - last.x, p.y - last.y) > 0.5) path.push({ ...p, t: e.timeStamp });
      this.lane.ball.x = Math.max(1 - HALF, Math.min(HALF - 1, p.x));
      this.lane.ball.y = Math.max(FOUL, Math.min(LENGTH + 10, p.y));
    };
    const release = (now: number) => {
      done = true;
      // scrolled away with the ball in the hand
      if (!this.roller.docked) return this.putBack();
      const last = path[path.length - 1],
        recent = path.findIndex((p) => now - p.t < 120),
        // a quick flick may have left a single recent point: measure from the one before it
        start = path[Math.max(0, Math.min(recent, path.length - 2))];
      if (recent >= 0 && start !== last) {
        const dt = Math.max(0.016, (last.t - start.t) / 1000),
          dx = last.x - start.x,
          dy = last.y - start.y;
        if (-dy / dt > 40 && this.throw(Math.atan2(dx, -dy), Math.hypot(dx, dy) / dt)) return;
      }
      this.putBack();
    };
    return {
      move: (_, e) => {
        if (done) return;
        carry(e);
        if (this.lane.ball.y === FOUL) release(e.timeStamp);
      },
      end: (_, e) => {
        this.held = false;
        askTilt();
        if (done) return;
        if (e.type === 'pointercancel') return this.putBack();
        carry(e);
        if (moved > 4) return release(e.timeStamp);
        if (!this.throw(0, 250)) this.putBack();
      },
    };
  }

  private putBack(): void {
    Object.assign(this.lane.ball, { x: 0, y: LENGTH });
    this.turned = { x: 0, y: LENGTH };
  }

  layout(w: number, h: number): number {
    const m = margin(w),
      wide = isWide(w),
      size = w >= 400 ? 2 : 1,
      textW = wide ? Math.round(w * 0.34) : w - m * 2;
    h = Math.max(h, 150);
    // long enough for the lane to open slowly, and to stay open for a few throws
    const height = calm.matches ? h : Math.round(h * 4.6);
    this.view = { w, h, size, textW, handleY: 0, focal: Math.min(h * 1.12, w * 1.45) };
    this.space.resize(w, h);
    this.dolly = 0;
    this.progress = -1;
    return height;
  }

  /** From right above the ball to behind it, then some of the way with it down the lane. */
  private film(): void {
    const { h, focal } = this.view,
      tilt = smooth(0.22, 0.6, this.progress),
      angle = mix(Math.PI / 2, 0.4476, tilt),
      eye: Vector = [0, mix(112, 74, tilt) - this.dolly * 0.12, mix(LENGTH - 12, LENGTH + 66, tilt) - this.dolly];
    // it follows the ball by looking a little lower
    const drop = angle + this.dolly * 0.0006;
    this.space.camera.look(eye, [0, eye[1] - Math.sin(drop) * 100, eye[2] - Math.cos(drop) * 100], { zoom: focal / h });
    this.stale = true;
    if (this.dolly) return;
    this.placeHandle();
    this.handle.hidden = this.progress < READY;
  }

  /** Where the ball of the page has to go to become the one of the lane. */
  private dock(): Dock | null {
    const top = this.top * oled.pitch - scrollY,
      bottom = top + this.height * oled.pitch,
      tall = document.documentElement.clientHeight;
    if (calm.matches) {
      // the scene is one screen tall, so it hardly ever lines up with the viewport
      if (Math.min(bottom, tall) - Math.max(top, 0) < tall / 2) return null;
    } else if (top > oled.pitch || bottom < tall - oled.pitch) return null;
    const idle = !this.lane.rolling && !this.pause;
    if (!idle && !this.roller.docked) return null;
    const { ball } = this.lane,
      over = ball.y < EDGE,
      { camera } = this.space,
      [x, y, far] = camera.project(ball.x, BALL + ball.h, ball.y),
      // With reduced motion the lane scrolls with the page instead of staying pinned.
      offset = calm.matches ? this.top - Math.round(scrollY / oled.pitch) : 0,
      // the end of the lane hides what has gone down behind it
      cut = over ? camera.project(ball.x, 0, EDGE)[1] + offset : undefined;
    return { x, y: y + offset, r: (BALL * this.view.focal) / far, cut, gone: ball.h <= -PIT + 1 };
  }

  /** Returns whether the lane was ready for it. */
  private throw(angle: number, speed: number): boolean {
    if (this.lane.rolling || this.pause > 0 || this.progress < READY || !this.roller.docked) return false;
    // no hand is perfectly steady: the same aim must not be a strike every time
    angle += (Math.random() + Math.random() - 1) * 0.045;
    speed = Math.max(150, Math.min(330, speed));
    this.lane.throw(Math.sin(angle) * speed, -Math.cos(angle) * speed);
    return true;
  }

  private count(): void {
    const { pins, gutter } = this.lane,
      down = pins.filter((pin) => pin.down).length,
      cleared = down === pins.length;
    this.thrown++;
    const mark = cleared ? (this.thrown === 1 ? 'STRIKE' : 'SPARE') : null;
    this.call = { text: mark ?? (down ? `${down} DOWN` : gutter ? 'GUTTER' : 'MISS'), shown: 0 };
    if (mark === 'STRIKE') this.flash = calm.matches ? 0 : 1;
    this.lane.rolling = false;
    this.pause = RESET;
    this.changed = false;
  }

  /** Takes away what has fallen, and sets a new rack if there is to be one. */
  private change(): void {
    this.changed = true;
    this.stale = true;
    this.lane.ready();
    this.turned = { x: 0, y: LENGTH };
    if (this.thrown < 2 && this.lane.pins.length) return;
    this.thrown = 0;
    this.lane.rack();
    this.racked = calm.matches ? 1 : 0;
  }

  private step(dt: number): void {
    const { lane, turned } = this,
      { x, y } = lane.ball;
    if (lane.rolling || this.pause > 0 || this.flash > 0 || this.racked < 1) this.stale = true;
    this.steer(dt);
    this.roller.sphere.roll((x - turned.x) / BALL, (y - turned.y) / BALL);
    this.turned = { x, y };
    if (lane.step(dt)) this.count();
    this.racked = Math.min(1, this.racked + dt / DROP);
    this.flash = Math.max(0, this.flash - dt);
    this.call.shown = !this.changed ? Math.min(1, this.call.shown + dt * 2.5) : Math.max(0, this.call.shown - dt * 4);
    if (this.pause > 0) {
      this.pause = Math.max(0, this.pause - dt);
      if (!this.changed && RESET - this.pause >= CHANGE) this.change();
    }
    if (calm.matches) return;
    const goal = lane.rolling || !this.changed ? Math.max(0, Math.min(80, (LENGTH - lane.ball.y) * 0.5)) : 0;
    if (goal === this.dolly) return;
    this.dolly += (goal - this.dolly) * (1 - Math.exp(-dt * 4));
    // all the way: the ball can be grabbed again only once the camera is back
    if (Math.abs(goal - this.dolly) < 0.05) this.dolly = goal;
    this.film();
  }

  /** Leaning the device moves the waiting ball across the lane, and bends the path of a rolling one. */
  private steer(dt: number): void {
    const { lane, roller } = this,
      { x } = roller.tilt;
    lane.lean = x * 45;
    if (!x || lane.rolling || this.pause > 0 || this.held || this.progress < READY || !roller.docked) return;
    lane.ball.x = Math.max(BALL - HALF, Math.min(HALF - BALL, lane.ball.x + x * 50 * dt));
    this.placeHandle();
    this.stale = true;
  }

  private placeHandle(): void {
    const [px, py, far] = this.space.camera.project(this.lane.ball.x, BALL, LENGTH),
      reach = (BALL * this.view.focal) / far + 6;
    this.view.handleY = py - reach;
    this.handle.x = px - reach;
    this.handle.w = this.handle.h = reach * 2;
  }

  private objects(): SpaceObject[] {
    return this.lane.pins.map((pin, i) => pose(pin, landing(i, this.progress) + fall(this.racked)));
  }

  draw(_: number, dt: number, scroll: number): void {
    const { w, h, textW, size } = this.view,
      { space, height } = this,
      top = pinned(scroll, height, h),
      progress = height > h ? top / (height - h) : 1;
    if (progress !== this.progress) {
      this.progress = progress;
      this.film();
    }
    this.step(dt);
    // the view stays on screen while the page goes by
    this.handle.y = top + this.view.handleY;
    if (this.stale) {
      this.stale = false;
      this.lamp.power = 1.1 + this.flash * 0.7 * Math.abs(Math.sin(this.flash * 12));
      space.objects = this.objects();
      space.render();
    }
    oled.drawPixels(0, top, w, h, space.light);
    oled.setOrigin(0, top - scroll);
    this.drawSign();
    // the camera goes up to the pins, where the instructions would be in the way
    if (!this.lane.rolling && !this.pause) write(this.heading, margin(w), margin(w), textW, size);
    const { text, shown } = this.call;
    if (shown > 0) drawGiant(text, Math.round((h - giant(text, w).height) / 2), INVERSE, shown);
  }

  /** Hangs over the pins, as far as they are. */
  private drawSign(): void {
    const lit = smooth(0.5, 0.62, this.progress);
    if (!lit) return;
    const { camera } = this.space,
      [px, py, far] = camera.project(0, 40, EDGE),
      k = this.view.focal / far,
      size = Math.max(1, Math.round(k * 0.75)),
      w = textWidth('BOWLED', size) + size * 10,
      h = size * 13,
      x = Math.round(px - w / 2),
      y = Math.round(py - h);
    oled.fillRect(x, y, w, h, gray(0, 255 * lit)).drawRect(x, y, w, h, gray(165, 255 * lit));
    write('BOWLED', x + size * 5, y, Infinity, size, gray(255, 255 * lit));
  }
}
