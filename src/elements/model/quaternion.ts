export type Vec = [number, number, number];
/** x, y, z, w */
export type Quat = [number, number, number, number];

/** Scales a vector or quaternion to length 1. */
export const unit = <T extends number[]>(v: T): T => {
  const l = Math.hypot(...v) || 1;
  return v.map((c) => c / l) as T;
};
/** Rotation `b`, then `a`. */
export const times = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
/** The rotation described by a vector: its direction is the axis, its length the angle. */
export const spinBy = (v: Vec): Quat => {
  const a = Math.hypot(...v),
    s = a > 1e-6 ? Math.sin(a / 2) / a : 0.5;
  return [v[0] * s, v[1] * s, v[2] * s, Math.cos(a / 2)];
};
/** The shortest rotation that takes one unit vector onto another. */
export const between = (a: Vec, b: Vec): Quat => {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return d < -0.9999
    ? [0, 1, 0, 0]
    : unit([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0], 1 + d]);
};
export const matrix = ([x, y, z, w]: Quat): number[] => [
  1 - 2 * (y * y + z * z),
  2 * (x * y - z * w),
  2 * (x * z + y * w),
  2 * (x * y + z * w),
  1 - 2 * (x * x + z * z),
  2 * (y * z - x * w),
  2 * (x * z - y * w),
  2 * (y * z + x * w),
  1 - 2 * (x * x + y * y),
];
