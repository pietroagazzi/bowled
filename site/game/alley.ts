/** How the lane and its pins look. */
import { rotate, type SpaceObject } from '../../src/space/index.ts';
import { pin as pinMesh } from '../figure/shapes.ts';
import { hash, smooth } from '../ui/math.ts';
import { EDGE, GUTTER, HALF, PIT, type Pin } from './lane.ts';

export const LENGTH = 170;
/** Seconds between a throw and the next, and the moment in it when the pins are changed. */
export const RESET = 1.4;
export const CHANGE = 0.8;
/** Seconds a new rack takes to come down. */
export const DROP = 0.45;
/** How far up the lane the hand can carry the ball: past it, it is thrown. */
export const FOUL = LENGTH - 45;
/** How far into the scene, from 0 to 1, the lane can be played. */
export const READY = 0.62;
/** Boards on each side of the middle, gutters included. */
export const BOARDS = 11;

export const standing = pinMesh(24);

/** Boards, arrows and gutters. */
function boards(x: number, z: number): number {
  const side = Math.abs(x);
  if (z < EDGE || side > HALF + GUTTER + 2) return 0;
  if (side > HALF + GUTTER) return 0.5;
  if (side > HALF) return 0.05;
  if (Math.abs(z - (LENGTH - 9)) < 0.9) return 0.9;
  const arrow = Math.round(x / 12),
    tip = 96 + Math.abs(arrow) * 5;
  if (Math.abs(arrow) < 3 && z > tip && z < tip + 8 && Math.abs(x - arrow * 12) < (z - tip) * 0.28) return 0.8;
  const board = Math.floor((x + HALF) / 4.25);
  if (Math.abs(z - 128) < 1.2 && Math.abs((Math.abs(x) % 6) - 3) < 1 && side > 4 && side < 28) return 0.7;
  return 0.12 + 0.09 * hash(board, Math.floor(z / 46 + hash(board, 3) * 4));
}

/** Light of the floor when the lane is `progress` open: the boards run out from the ball, the middle ones first. */
export function floor(x: number, z: number, progress: number): number {
  if (progress < 0.3) {
    const run = smooth(0, 0.22, progress) * (BOARDS + 6) - Math.floor(Math.abs(x) / 4.25);
    if (run <= 0 || Math.abs(z - LENGTH) > run * run * 5 + run * 8) return 0;
  }
  return boards(x, z);
}

/** Height left to fall, `t` of the way down: as a weight does, then one bounce. */
export const fall = (t: number): number =>
  t < 0.75 ? 60 * (1 - (t / 0.75) ** 2) : 3 * Math.sin(((t - 0.75) / 0.25) * Math.PI);

/** How high above its spot a pin still is while the lane opens. */
export function landing(i: number, progress: number): number {
  return fall(Math.min(1, Math.max(0, (progress - 0.44 - ((i * 7) % 10) * 0.012) / 0.09)));
}

/** A pin, standing or fallen. */
export function pose(pin: Pin, lift: number): SpaceObject {
  if (!pin.down) return { mesh: standing, at: [pin.x, lift, pin.y], shade: 0.9, gloss: 0.6 };
  const lean = Math.min(1, pin.since * 4) ** 2 * (Math.PI / 2) + pin.tumble,
    dx = Math.sin(pin.heading),
    dz = Math.cos(pin.heading),
    over = Math.sin(lean),
    up = Math.cos(lean),
    // the physics follows its belly, which is 7 from the foot and 3.6 thick
    belly = 3.6 * Math.abs(over) + 7 * Math.abs(up),
    // it gets darker down the pit
    shade = 0.9 * (1 - 0.7 * Math.min(1, Math.max(0, -pin.h) / PIT));
  return {
    mesh: standing,
    at: [pin.x - dx * 7 * over, belly - 7 * up + pin.h, pin.y - dz * 7 * over],
    rotation: rotate([dz, 0, -dx], lean),
    shade,
    gloss: 0.6,
  };
}
