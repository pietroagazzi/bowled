/** Radians of shake from the hand that do nothing. */
const DEAD = 0.05;
/** Radians past that for the full pull. */
const FULL = 0.3;
/** Seconds over which a new way of holding the device becomes the level one. */
const SETTLE = 8;

/** Which way the device leans from how it is held, from -1 to 1: x to the right of the screen, y down it. */
export interface Tilt {
  x: number;
  y: number;
}

const DEG = Math.PI / 180;
const pull = (a: number): number => Math.sign(a) * Math.min(1, Math.max(0, Math.abs(a) - DEAD) / FULL);

let asked = false;

/** iOS sends nothing before the visitor allows it, and takes the question only while they are touching the page. */
export function askTilt(): void {
  // desktop Safari and pages not served over https have no such event at all
  const event = globalThis.DeviceOrientationEvent as unknown as
    { requestPermission?: () => Promise<string> } | undefined;
  if (asked || !event?.requestPermission || !matchMedia('(pointer: coarse)').matches) return;
  asked = true;
  // refused for want of a gesture: the next one may do
  event.requestPermission().catch(() => (asked = false));
}

/** Follows the device. Where no orientation ever comes, the tilt stays level. */
export function watchTilt(): Tilt {
  const tilt = { x: 0, y: 0 };
  let level: { roll: number; pitch: number; turn: number; at: number } | null = null;
  addEventListener('deviceorientation', ({ beta, gamma, timeStamp }) => {
    // a laptop with no sensor sends one event with nothing in it
    if (beta === null || gamma === null) return;
    const b = beta * DEG,
      g = gamma * DEG,
      // from where gravity points: beta and gamma themselves jump when the device is held upright
      roll = Math.asin(Math.cos(b) * Math.sin(g)),
      pitch = Math.atan2(Math.sin(b), Math.cos(b) * Math.cos(g)),
      turn = screen.orientation?.angle ?? 0;
    if (!level || level.turn !== turn || timeStamp - level.at > 1000) level = { roll, pitch, turn, at: timeStamp };
    const k = 1 - Math.exp(-(timeStamp - level.at) / 1000 / SETTLE);
    level.at = timeStamp;
    const x = roll - level.roll,
      y = Math.atan2(Math.sin(pitch - level.pitch), Math.cos(pitch - level.pitch));
    level.roll += x * k;
    level.pitch += y * k;
    // the sensor keeps the axes of the device when the screen turns
    const [sx, sy] = turn === 90 ? [y, -x] : turn === 180 ? [-x, -y] : turn === 270 ? [-y, x] : [x, y];
    tilt.x = pull(sx);
    tilt.y = pull(sy);
  });
  return tilt;
}
