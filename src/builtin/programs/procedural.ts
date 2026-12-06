import { ink, fade } from '../../core/paint/ink.ts';
import { eased, type ProgramFactory } from '../../plugin/program.ts';
import { sin, hash, TAU } from '../../shared/math.ts';

/** A ball under a moving light, or the pointer's: terminator, cast shadow and reflected light. */
export const sphere: ProgramFactory = (w, h) => {
  const r = Math.min(w, h) * 0.36,
    invR = 1 / r,
    cx = w / 2,
    cy = h * 0.46,
    floor = cy + r,
    floorBand = floor - r * 0.3,
    invBand = 1 / (r * 0.3),
    invSx = 1 / (r * 1.25),
    invSy = 1 / (r * 0.24),
    near = eased(140),
    px = eased(60),
    py = eased(60),
    out = new Uint8Array(w * h),
    floorX = Float32Array.from({ length: w }, (_, x) => 0.24 * Math.exp(-(((x - cx) / w) ** 2) * 5));
  return (s, t, _ink, p) => {
    // the pointer takes the light in hand
    const a = t * 0.0008,
      k = near(p.inside ? 1 : 0, t),
      mx = px((p.x - cx) * invR, t),
      my = py((p.y - cy) * invR, t);
    const lx = Math.cos(a) * 0.75 * (1 - k) + mx * 0.8 * k,
      ly = -0.55 * (1 - k) + Math.min(0.6, my * 0.8) * k,
      lz = (sin(a) * 0.35 + 0.45) * (1 - k) + 0.55 * k,
      n = Math.hypot(lx, ly, lz),
      lxN = lx / n,
      lyN = ly / n,
      lzN = lz / n,
      sxOff = lx * r * 1.1 - cx;
    for (let y = 0, o = 0; y < h; y++) {
      const dy = (y + 0.5 - cy) * invR,
        dy2 = dy * dy,
        dyPos = dy > 0 ? dy * 0.1 + 0.02 : 0.02,
        sy = (y - floor) * invSy,
        sy2 = sy * sy,
        shadowY = y < floorBand ? 0 : Math.min(1, (y - floorBand) * invBand);
      for (let x = 0; x < w; x++, o++) {
        const dx = (x + 0.5 - cx) * invR,
          q = dx * dx + dy2;
        let v: number;
        if (q < 1) {
          const dz = Math.sqrt(1 - q),
            l = dx * lxN + dy * lyN + dz * lzN;
          if (l > 0) {
            const l2 = l * l,
              l4 = l2 * l2,
              l8 = l4 * l4;
            v = l * 0.8 + l8 * l8 * l8 * 0.5 + dyPos;
          } else v = dyPos;
        } else if (shadowY === 0) {
          out[o] = 0;
          continue;
        } else {
          const sx = (x + sxOff) * invSx;
          v = floorX[x] * shadowY * (1 - 0.95 * Math.exp(-(sx * sx + sy2)));
        }
        out[o] = v <= 0 ? 0 : v >= 1 ? 255 : (v * 255) | 0;
      }
    }
    s.cover(0, 0, w, h, out);
  };
};

export const rain: ProgramFactory = (w, h) => (s, t, tone) => {
  for (let x = 0; x < w; x++) {
    const speed = 0.012 + hash(x, 1) * 0.03,
      len = 6 + hash(x, 2) * h * 0.6,
      span = h + len;
    const head = (t * speed + hash(x, 3) * span) % span;
    for (let k = 0; k < len; k++) {
      const y = Math.floor(head - k);
      if (y >= 0 && y < h) s.px(x, y, fade(tone, (1 - k / len) * (0.35 + 0.65 * hash(x * 7 + y, Math.floor(t / 160)))));
    }
  }
};

export const stars: ProgramFactory = (w, h) => {
  const n = Math.round((w * h) / 14),
    cos = new Float32Array(n),
    sine = new Float32Array(n),
    depth = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = hash(i, 1) * TAU,
      r = (hash(i, 3) * 0.5 + 0.06) * w * 0.5;
    cos[i] = Math.cos(a) * r;
    sine[i] = Math.sin(a) * r;
    depth[i] = hash(i, 2);
  }
  const cx = eased(220, w / 2),
    cy = eased(220, h / 2),
    boost = eased(260);
  let way = 0,
    last = 0;
  return (s, t, tone, p) => {
    // the pointer steers, a press jumps to warp
    const x0 = cx(p.inside ? p.x : w / 2, t),
      y0 = cy(p.inside ? p.y : h / 2, t),
      warp = boost(p.held ? 1 : 0, t);
    way += Math.min(100, Math.max(0, t - last)) * 0.00022 * (1 + warp * 5);
    last = t;
    for (let i = 0; i < n; i++) {
      const z = 1 - ((depth[i] + way) % 1),
        x = x0 + cos[i] / z,
        y = y0 + sine[i] / z;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      if (warp > 0.05)
        s.line(x0 + cos[i] / (z + 0.13 * warp), y0 + sine[i] / (z + 0.13 * warp), x, y, fade(tone, (1 - z) * 0.7));
      s.px(x, y, fade(tone, (1 - z) * 1.6));
    }
  };
};

export const spectrum: ProgramFactory = (w, h) => {
  const n = Math.floor((w + 1) / 4),
    peak = new Float32Array(n);
  return (s, t) => {
    for (let i = 0; i < n; i++) {
      const v = Math.abs(
        sin(t * 0.0021 + i * 0.55) * 0.55 + sin(t * 0.0047 + i * 1.7) * 0.32 + sin(t * 0.009 + i * 2.9) * 0.18,
      );
      const b = Math.round(Math.min(1, v) * (h - 1));
      peak[i] = Math.max(b, peak[i] - 0.22);
      for (let y = 0; y < b; y++) s.rect(i * 4, h - 1 - y, 3, 1, ink((50 + (y / h) * 190) | 0));
      s.rect(i * 4, h - 1 - Math.round(peak[i]), 3, 1, ink(255));
    }
  };
};

export const ripples: ProgramFactory = (w, h) => (s, t, tone) => {
  const x0 = w * (0.5 + 0.4 * sin(t * 0.0004)),
    y0 = h * (0.5 + 0.4 * Math.cos(t * 0.0005)),
    x1 = w * (0.5 + 0.4 * sin(t * 0.0008 + 2)),
    y1 = h * (0.5 + 0.4 * Math.cos(t * 0.001 + 1)),
    x2 = w * (0.5 + 0.4 * sin(t * 0.0012 + 4)),
    y2 = h * (0.5 + 0.4 * Math.cos(t * 0.0015 + 2));
  const phase = t * 0.005;
  for (let y = 0; y < h; y++) {
    const dy0 = y - y0,
      dy02 = dy0 * dy0,
      dy1 = y - y1,
      dy12 = dy1 * dy1,
      dy2 = y - y2,
      dy22 = dy2 * dy2;
    for (let x = 0; x < w; x++) {
      const dx0 = x - x0,
        dx1 = x - x1,
        dx2 = x - x2;
      const v =
        sin(Math.sqrt(dx0 * dx0 + dy02) * 0.55 - phase) +
        sin(Math.sqrt(dx1 * dx1 + dy12) * 0.55 - phase) +
        sin(Math.sqrt(dx2 * dx2 + dy22) * 0.55 - phase);
      if (v > 0.4) s.px(x, y, fade(tone, (v - 0.4) / 2.2));
    }
  }
};

export const cube: ProgramFactory = (w, h) => (s, t, tone) => {
  const r = Math.min(w, h) * 0.44,
    a = t * 0.0009,
    b = t * 0.0006;
  const pts = Array.from({ length: 8 }, (_, i) => {
    let x = i & 1 ? 1 : -1,
      y = i & 2 ? 1 : -1,
      z = i & 4 ? 1 : -1;
    [x, z] = [x * Math.cos(a) - z * sin(a), x * sin(a) + z * Math.cos(a)];
    [y, z] = [y * Math.cos(b) - z * sin(b), y * sin(b) + z * Math.cos(b)];
    const k = (r * 2.1) / (z + 4.2);
    return [w / 2 + x * k, h / 2 + y * k, z];
  });
  for (let i = 0; i < 8; i++)
    for (const bit of [1, 2, 4]) {
      const j = i ^ bit;
      if (j > i)
        s.line(pts[i][0], pts[i][1], pts[j][0], pts[j][1], fade(tone, 0.95 - (pts[i][2] + pts[j][2] + 3) * 0.12));
    }
};

/** Metaballs, lit as drops of mercury. */
export const blobs: ProgramFactory = (w, h) => {
  const size = eased(200),
    px = eased(70),
    py = eased(70),
    k = Math.min(w, h) ** 2 * 0.028,
    out = new Uint8Array(w * h);
  const X = new Float32Array(5),
    Y = new Float32Array(5),
    K = new Float32Array(5).fill(k),
    DY = new Float32Array(5),
    DY2 = new Float32Array(5);
  return (s, t, _ink, p) => {
    for (let i = 0; i < 4; i++) {
      X[i] = w / 2 + sin(t * 0.0007 * (1 + i * 0.3) + i * 1.9) * w * 0.36;
      Y[i] = h / 2 + sin(t * 0.0009 * (1 + i * 0.22) + i * 2.6 + 1.57) * h * 0.34;
    }
    // the fifth drop is yours
    X[4] = px(p.x, t);
    Y[4] = py(p.y, t);
    K[4] = k * size(p.inside ? (p.held ? 1.9 : 0.8) : 0, t);
    for (let y = 0, o = 0; y < h; y++) {
      for (let i = 0; i < 5; i++) {
        const dy = (DY[i] = y - Y[i]);
        DY2[i] = dy * dy + 1;
      }
      for (let x = 0; x < w; x++, o++) {
        let v = 0,
          gx = 0,
          gy = 0;
        for (let i = 0; i < 5; i++) {
          const dx = x - X[i],
            d = 1 / (dx * dx + DY2[i]),
            f = K[i] * d;
          v += f;
          gx += dx * f * d;
          gy += DY[i] * f * d;
        }
        if (v < 0.85) {
          out[o] = 0;
          continue;
        }
        const rim = v >= 1.75 ? 1 : (v - 0.85) / 0.9,
          g = Math.sqrt(gx * gx + gy * gy) || 1,
          tilt = Math.sqrt(1 - rim * 0.98);
        const l = (gx / g) * tilt * -0.5 + (gy / g) * tilt * -0.6 + Math.sqrt(1 - tilt * tilt) * 0.65;
        if (l <= 0) out[o] = 14;
        else {
          const l2 = l * l,
            l4 = l2 * l2,
            l8 = l4 * l4,
            val = (14 + l * 190 + l8 * l4 * l2 * 400) | 0;
          out[o] = val >= 255 ? 255 : val;
        }
      }
    }
    s.cover(0, 0, w, h, out);
  };
};
