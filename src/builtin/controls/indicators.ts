import { clamp01, sin } from '../../shared/math.ts';
import { fade, type Ink } from '../../core/paint/ink.ts';
import type { Surface } from '../../core/paint/surface.ts';
import { snap, type Geometry } from '../../core/paint/anchor.ts';
import { num, type Paint } from './common.ts';
import { drawLine, fontOf, lineOf } from '../../core/paint/text.ts';

/** Segmented bar. */
function segments(s: Surface, g: Geometry, k: number, color: Ink): void {
  s.frame(g.x, g.y, g.w, g.h, fade(color, 0.5), { radius: 1 });
  const inner = g.w - 4,
    lit = Math.round(clamp01(k) * inner);
  for (let i = 0; i < inner; i++)
    if (i % 4 !== 3)
      s.fill(g.x + 2 + i, g.y + 2, 1, g.h - 4, i < lit ? color : fade(color, 0.1), { shade: i < lit ? 0.55 : 0 });
}

export function meter(m: HTMLMeterElement, g: Geometry, ink: Ink): Paint {
  const k = (m.value - m.min) / (m.max - m.min || 1);
  return (s) => segments(s, g, k, ink);
}

export function progress(el: HTMLProgressElement, g: Geometry, color: Ink): Paint {
  if (el.position >= 0) return (s) => segments(s, g, el.position, color);
  return (s, now) => {
    s.frame(g.x, g.y, g.w, g.h, fade(color, 0.5), { radius: 1 });
    const inner = g.w - 4,
      t = s.still ? 0 : now;
    // a thread of plasma running along the tube
    for (let i = 0; i < inner; i++) {
      const v = sin(i * 0.11 - t * 0.0042 + 1.6 * sin(i * 0.035 + t * 0.0013)) + sin(i * 0.063 - t * 0.0027),
        k = 0.5 + 0.25 * v;
      for (let j = 0, n = g.h - 4; j < n; j++) {
        const d = (j - (n - 1) / 2) / n - 0.22 * sin(i * 0.16 - t * 0.005);
        s.px(g.x + 2 + i, g.y + 2 + j, fade(color, 0.06 + 0.94 * k * k * Math.max(0, 1 - d * d * 5)));
      }
    }
    s.again(33);
  };
}

export function marker(el: HTMLLIElement, cs: CSSStyleDeclaration, g: Geometry, color: Ink): Paint | null {
  const type = cs.listStyleType;
  if (type === 'none' || cs.display !== 'list-item') return null;
  const font = fontOf(cs, g.pitch);
  let label = '•';
  if (type === 'decimal') {
    let n = (el.parentElement as HTMLOListElement).start ?? 1;
    for (let e = el.previousElementSibling; e; e = e.previousElementSibling) n++;
    label = `${n}.`;
  } else if (type === 'square') label = '■';
  else if (type === 'circle') label = '○';
  const line = lineOf(label, font),
    w = Math.round(line.offsets.at(-1)!);
  const y = g.y + snap(num(cs.paddingTop) / g.pitch);
  return (s) => drawLine(s, line, g.x - w - 4 * font.scale, y, font, color);
}

export function summary(el: Element, cs: CSSStyleDeclaration, g: Geometry, ink: Ink): Paint {
  const open = (el.parentElement as HTMLDetailsElement).open;
  const y = g.y + snap(num(cs.paddingTop) / g.pitch);
  return (s) => s.char(open ? '▼' : '▶', g.x, y, ink);
}
