import type { PointerInfo } from '../plugin/paint.ts';

export type { PointerInfo };

/** A pointer seen by a field, in the same coordinates as `gx, gy`. */
export interface Pull {
  x: number;
  y: number;
  near: number;
  down: number;
  presses: readonly { x: number; y: number; t: number }[];
}

/** How long a press keeps rippling. */
export const PRESS_MS = 1500;

/** Follows the pointer in surface cells. It never asks for frames: whoever draws it does. */
export class Pointer {
  x = -1e4;
  y = -1e4;
  vx = 0;
  vy = 0;
  hover: Node | null = null;
  grabbed: Node | null = null;
  presses: { x: number; y: number; t: number }[] = [];
  /** Eased position, presence and pressure, for fields. */
  private sx = -1e4;
  private sy = -1e4;
  private near = 0;
  private down = 0;
  private cx = -1e4;
  private cy = -1e4;

  move(e: PointerEvent): void {
    this.cx = e.clientX;
    this.cy = e.clientY;
    this.hover = e.target as Node;
  }

  press(e: PointerEvent, t: number, origin: DOMRect, pitch: number, ox: number, oy: number): void {
    this.move(e);
    this.grabbed = e.target as Node;
    this.presses = [
      ...this.presses.filter((p) => t - p.t < PRESS_MS).slice(-3),
      { x: (e.clientX - origin.left) / pitch + ox, y: (e.clientY - origin.top) / pitch + oy, t },
    ];
  }

  release(e: PointerEvent): void {
    this.grabbed = null;
    if (e.pointerType !== 'mouse') this.hover = null;
  }

  leave(): void {
    this.hover = this.grabbed = null;
  }

  step(dt: number, origin: DOMRect, pitch: number): void {
    const x = (this.cx - origin.left) / pitch,
      y = (this.cy - origin.top) / pitch;
    const k = 1 - Math.exp(-dt / 45),
      far = this.near < 0.02,
      d = Math.max(4, dt);
    const jump = Math.abs(x - this.x) + Math.abs(y - this.y) > 400;
    this.vx += ((jump ? 0 : (x - this.x) / d) - this.vx) * 0.5;
    this.vy += ((jump ? 0 : (y - this.y) / d) - this.vy) * 0.5;
    this.x = x;
    this.y = y;
    this.sx = far ? x : this.sx + (x - this.sx) * k;
    this.sy = far ? y : this.sy + (y - this.sy) * k;
    this.near += ((this.hover ? 1 : 0) - this.near) * (1 - Math.exp(-dt / 160));
    this.down += ((this.grabbed ? 1 : 0) - this.down) * (1 - Math.exp(-dt / 110));
  }

  /** For fields: `ox, oy` is the lattice cell at the top left of the surface. */
  pull(ox: number, oy: number): Pull {
    return { x: this.sx + ox, y: this.sy + oy, near: this.near, down: this.down, presses: this.presses };
  }

  get active(): boolean {
    return this.near > 0.05;
  }

  local(el: Element, x: number, y: number): PointerInfo {
    return {
      x: this.x - x,
      y: this.y - y,
      vx: this.vx,
      vy: this.vy,
      inside: !!this.hover && el.contains(this.hover),
      held: !!this.grabbed && el.contains(this.grabbed),
    };
  }
}
