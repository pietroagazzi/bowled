import type { Texture } from '../../src/space/index.ts';

const SIDE = 64;
/** Where the lamp is: right, down and towards the eye. */
const LAMP = [-0.55, -0.6, 0.75];

/**
 * What a chrome surface shows, by the normal as the camera sees it: a horizon in the reflection, with a lamp
 * above it. The values are squared, because `Space` takes the root of the light it is given.
 */
export const chrome: Texture = (() => {
  const buffer = new Uint8Array(SIDE * SIDE),
    [lx, ly, lz] = LAMP,
    l = Math.hypot(lx, ly, lz),
    hl = Math.hypot(lx / l, ly / l, lz / l + 1);
  for (let j = 0, i = 0; j < SIDE; j++)
    for (let k = 0; k < SIDE; k++, i++) {
      const x = ((k + 0.5) / SIDE) * 2 - 1,
        y = ((j + 0.5) / SIDE) * 2 - 1,
        z = Math.sqrt(Math.max(0, 1 - x * x - y * y)),
        diffuse = (x * lx + y * ly + z * lz) / l,
        spec = Math.max(0, (x * lx + y * ly + z * (lz + l)) / l / hl),
        rim = (1 - z) ** 3,
        // how far down the reflected ray points
        ry = 2 * z * y,
        sky = ry < 0 ? 0.16 + 0.5 * Math.min(1, -ry * 1.1) ** 1.4 : 0.5 * Math.max(0, 1 - ry * 2.3),
        edge = Math.exp(-((ry * 9) ** 2)),
        band = 0.14 * Math.sin(2 * z * x * 7 + ry * 3),
        light =
          Math.max(0, sky + edge * 0.35 + band * (1 - rim)) * (0.62 + 0.38 * Math.max(0, diffuse)) +
          spec ** 40 * 1.1 +
          rim * 0.25;
      buffer[i] = Math.min(1, light) ** 2 * 255;
    }
  return { width: SIDE, height: SIDE, buffer };
})();
