/** The physics of a lane seen from above. No drawing here, so that it can be tried without a page. */

export const BALL = 6;
export const PIN = 3.5;
/** Half the width between the gutters. */
export const HALF = 34;
export const GUTTER = 9;
/** Where the lane ends and the pit begins. */
export const EDGE = -16;
/** How low the gutters and the floor of the pit are. */
const TROUGH = 3;
export const PIT = 26;
/** The curtain at the far side of the pit. */
const BACK = EDGE - 30;
/** Units per second squared: a pin, 24 units tall, stands for one of 38 cm. */
const GRAVITY = 600;
const SPACING = 15;
/** Weight of the ball, in pins. */
const WEIGHT = 3.5;

export interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Height above the boards, below zero in a gutter or in the pit. */
  h: number;
  vh: number;
}

export interface Pin extends Body {
  down: boolean;
  /** Seconds since it was hit. */
  since: number;
  /** The way it falls: 0 is towards the player, a quarter turn is right. */
  heading: number;
  /** How fast it turns as it slides. */
  spin: number;
  /** How far past lying flat it has rolled over, in the air. */
  tumble: number;
}

const ground = ({ x, y }: Body): number => (y < EDGE ? -PIT : Math.abs(x) > HALF ? -TROUGH : 0);

/** Gravity, the floor under a body and the curtain. Returns whether it rests on something. */
function fly(body: Body, r: number, dt: number): boolean {
  const low = ground(body);
  if (body.h > low || body.vh > 0) {
    body.vh -= GRAVITY * dt;
    body.h += body.vh * dt;
  }
  // once down there, the end of the lane is a wall
  if (body.h < -TROUGH - 1 && body.y > EDGE - r) {
    body.y = EDGE - r;
    body.vy = -Math.abs(body.vy) * 0.2;
  }
  if (body.y < BACK + r) {
    body.y = BACK + r;
    body.vy = Math.abs(body.vy) * 0.15;
    body.vx *= 0.5;
  }
  if (body.h > low) return false;
  body.h = low;
  if (body.vh < -45) {
    body.vh *= -0.3;
    body.vx *= 0.7;
    body.vy *= 0.7;
  } else body.vh = 0;
  return true;
}

export class Lane {
  ball: Body = { x: 0, y: 0, vx: 0, vy: 0, h: 0, vh: 0 };
  pins: Pin[] = [];
  rolling = false;
  gutter = false;
  /** Sideways pull on the rolling ball, as on a lane that leans. */
  lean = 0;
  private time = 0;
  readonly length: number;

  /** `x` is 0 in the middle of the lane; the last row of pins stands at `y` 0, the ball waits at `length`. */
  constructor(length: number) {
    this.length = length;
    this.rack();
    this.ready();
  }

  rack(): void {
    this.pins = [];
    for (let row = 3; row >= 0; row--)
      for (let i = 0; i <= row; i++)
        this.pins.push({
          x: (i - row / 2) * SPACING,
          y: (3 - row) * SPACING * 0.866,
          vx: 0,
          vy: 0,
          h: 0,
          vh: 0,
          spin: 0,
          tumble: 0,
          down: false,
          since: 0,
          heading: 0,
        });
  }

  ready(): void {
    this.ball = { x: 0, y: this.length, vx: 0, vy: 0, h: 0, vh: 0 };
    this.rolling = this.gutter = false;
    this.pins = this.pins.filter((pin) => !pin.down);
  }

  throw(vx: number, vy: number): void {
    Object.assign(this.ball, { vx, vy });
    this.rolling = true;
    this.time = 0;
  }

  /** Returns true when the throw is over and the pins can be counted. */
  step(dt: number): boolean {
    if (!this.rolling) return false;
    this.time += dt;
    const parts = Math.max(1, Math.ceil(dt * 240));
    for (let n = 0; n < parts; n++) this.move(dt / parts);
    const rests = (body: Body) => Math.hypot(body.vx, body.vy) < 4 && body.h === ground(body) && !body.vh,
      still = this.pins.every((pin) => !pin.down || rests(pin)),
      gone = rests(this.ball);
    return (gone && still) || this.time > 7;
  }

  private move(dt: number): void {
    const { ball, pins } = this;
    if (!this.gutter && ball.y >= EDGE) ball.vx += this.lean * dt;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;
    if (!this.gutter && ball.y >= EDGE && Math.abs(ball.x) > HALF) {
      this.gutter = true;
      ball.x = Math.sign(ball.x) * (HALF + GUTTER / 2);
      ball.vy = -Math.max(90, Math.abs(ball.vy));
      ball.vx = 0;
    }
    if (fly(ball, BALL, dt) && ball.y < EDGE) this.drag(ball, 5, dt);
    for (const pin of pins) if (pin.down) this.slide(pin, dt);
    if (!this.gutter) for (const pin of pins) this.collide(ball, pin, BALL + PIN, WEIGHT);
    for (let i = 0; i < pins.length; i++)
      for (let j = i + 1; j < pins.length; j++)
        if (pins[i].down || pins[j].down) this.collide(pins[i], pins[j], PIN * 2, 1);
  }

  private drag(body: Body, rate: number, dt: number): void {
    const k = Math.exp(-dt * rate);
    body.vx *= k;
    body.vy *= k;
  }

  private slide(pin: Pin, dt: number): void {
    pin.since += dt;
    pin.x += pin.vx * dt;
    pin.y += pin.vy * dt;
    pin.heading += pin.spin * dt;
    const resting = fly(pin, PIN, dt);
    if (resting) {
      this.drag(pin, pin.y < EDGE ? 6 : 2.2, dt);
      pin.spin *= Math.exp(-dt * 3);
      // it ends up on its side, whichever way up it landed
      const flat = Math.round(pin.tumble / Math.PI) * Math.PI;
      pin.tumble += (flat - pin.tumble) * (1 - Math.exp(-dt * 14));
    } else if (pin.h < 0 && pin.y < EDGE) pin.tumble += (4 + Math.hypot(pin.vx, pin.vy) * 0.04) * dt;
    // the sides of the pit and of the lane
    const wall = HALF + GUTTER - PIN;
    if (Math.abs(pin.x) > wall) {
      pin.x = Math.sign(pin.x) * wall;
      pin.vx *= -0.5;
    }
  }

  /** `weight` is that of `a` next to a pin; `b` is always a pin. */
  private collide(a: Body, b: Pin, reach: number, weight: number): void {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      d = Math.hypot(dx, dy);
    if (!d || d >= reach || Math.abs(a.h - b.h) >= reach) return;
    const push = ((a.vx - b.vx) * dx + (a.vy - b.vy) * dy) / d;
    if (push <= 0) return;
    const impulse = (1.75 * push) / (1 / weight + 1);
    // a brush is not enough to topple a pin, and one that stands does not move
    const topples = push >= 25,
      other = 'down' in a ? (a as Pin) : null;
    if (topples || !other || other.down) {
      a.vx -= ((impulse / weight) * dx) / d;
      a.vy -= ((impulse / weight) * dy) / d;
    }
    if (topples || b.down) {
      b.vx += (impulse * dx) / d;
      b.vy += (impulse * dy) / d;
    }
    if (!topples) return;
    // a hard hit also throws the pin up, and a glancing one sets it turning
    const glance = ((a.vx - b.vx) * dy - (a.vy - b.vy) * dx) / d;
    for (const pin of other ? [other, b] : [b]) {
      if (!pin.down) {
        pin.heading = Math.atan2(pin.vx, pin.vy);
        pin.vh = Math.min(70, push * 0.25);
      }
      pin.spin += glance * 0.04;
      pin.down = true;
    }
  }
}
