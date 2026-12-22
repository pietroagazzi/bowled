import { latheMesh, tubeMesh, type Mesh, type Turn } from '../../src/space/index.ts';

/** A trefoil knot, centred on the origin. */
export const knot = (size: number, thickness: number): Mesh =>
  tubeMesh(
    (turn) => {
      const t = turn * Math.PI * 2,
        r = 2 + Math.cos(3 * t);
      return [(r * Math.cos(2 * t) * size) / 3, (r * Math.sin(2 * t) * size) / 3, (-Math.sin(3 * t) * size) / 2.4];
    },
    thickness,
    160,
    16,
  );

/** A bowling pin, `height` tall. */
export function pin(height: number, sides = 14): Mesh {
  const k = height / 24;
  const turns: Turn[] = [
    [1.7, 0], [2.6, 2], [3.5, 4.8], [3.8, 7.2], [3.5, 9.8], [2.6, 12.6], [1.75, 15], [1.6, 15.9, 0.15], [1.5, 16.8, 0.15],
    [1.5, 17.1], [1.55, 17.7], [1.7, 18.2, 0.15], [1.85, 19, 0.15], [1.95, 19.4], [2.1, 21], [1.8, 22.6], [1.1, 23.6], [0, 24],
  ]; // prettier-ignore
  return latheMesh([turns.map(([r, y, shade]) => [r * k, y * k, shade])], sides);
}
