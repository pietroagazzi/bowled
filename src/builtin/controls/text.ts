import { meet, type Surface } from '../../core/paint/surface.ts';
import { fade, parseInk, type Ink } from '../../core/paint/ink.ts';
import { invert, drawLine, fontOf, lineOf, rangeOf, type Font, type Line } from '../../core/paint/text.ts';
import { snap, type Geometry } from '../../core/paint/anchor.ts';
import { num, type Paint } from './common.ts';

const BLINK = 530;

interface Caret {
  start: number;
  end: number;
}

function caretOf(el: HTMLInputElement | HTMLTextAreaElement): Caret | null {
  if (document.activeElement !== el) return null;
  return el.selectionStart === null ? null : { start: el.selectionStart, end: el.selectionEnd ?? el.selectionStart };
}

/** Restarts the blink whenever the caret moves, like native carets do. */
const blinks = new WeakMap<Element, { key: string; t: number }>();

function drawCaret(
  s: Surface,
  el: Element,
  key: string,
  x: number,
  y: number,
  font: Font,
  color: Ink,
  now: number,
): void {
  let b = blinks.get(el);
  if (!b || b.key !== key) blinks.set(el, (b = { key, t: now }));
  const phase = (now - b.t) % (BLINK * 2);
  if (s.still || phase < BLINK) s.rect(x, y + font.scale, font.scale, Math.round(font.lead) - font.scale, color);
  s.again(BLINK - (phase % BLINK));
}

export function textField(el: HTMLInputElement, cs: CSSStyleDeclaration, g: Geometry, color: Ink, base: Ink): Paint {
  const { pitch: p, rect, anchor: a } = g;
  const font = fontOf(cs, p);
  const shown = el.type === 'password' ? '•'.repeat(el.value.length) : el.value;
  const text = shown || el.placeholder;
  const line = lineOf(text, font),
    off = line.offsets,
    end = shown ? off : [0];
  const left = rect.left + num(cs.borderLeftWidth) + num(cs.paddingLeft);
  const inner =
    rect.width - num(cs.borderLeftWidth) - num(cs.borderRightWidth) - num(cs.paddingLeft) - num(cs.paddingRight);
  const free = Math.max(0, inner - off.at(-1)! * p);
  const shift = cs.textAlign === 'center' ? free / 2 : /right|end/.test(cs.textAlign) ? free : 0;
  const lead = font.lead;
  const x = a.x(left + shift - el.scrollLeft);
  const y = a.y(rect.top + (rect.height - lead * p) / 2);
  const c = caretOf(el);
  const x0 = a.x(left),
    x1 = x0 + snap(inner / p);
  const bright = parseInk(cs.getPropertyValue('--bowled-bright'), color);
  return (s, now) => {
    const k = s.clip;
    s.clip = meet(k, { x0: x0 - 1, x1: x1 + 2, y0: k.y0, y1: k.y1 });
    drawLine(s, line, x, y, font, shown ? color : fade(color, 0.5));
    if (c) {
      const cx = Math.round(end[c.start] ?? 0),
        ce = Math.round(end[c.end] ?? 0);
      if (c.end > c.start) invert(s, x + cx, y, ce - cx, Math.round(lead), color, base);
      else drawCaret(s, el, `${c.start}|${shown}`, x + cx - 1, y, font, bright, now);
    }
    s.clip = k;
  };
}

/** Off-screen twin of a textarea: the browser wraps it for us. */
let mirror: HTMLElement | undefined;
const MIRRORED = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'letterSpacing',
  'lineHeight',
  'textAlign',
  'textTransform',
  'textIndent',
  'tabSize',
  'wordSpacing',
  'direction',
  'textRendering',
  'fontKerning',
] as const;

/** Where the browser put each code unit, and the glyphs of each character once drawn (valid for one epoch). */
interface Cells {
  key: string;
  x: Float32Array;
  y: Float32Array;
  epoch: number;
  lines: (Line | undefined)[];
}
const areas = new WeakMap<Element, Cells>();

function wrap(text: string, cs: CSSStyleDeclaration, width: number): [Float32Array, Float32Array] {
  if (!mirror) {
    mirror = document.createElement('div');
    mirror.setAttribute('aria-hidden', 'true');
    mirror.style.cssText =
      'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;contain:layout style;white-space:pre-wrap;overflow-wrap:break-word;z-index:-1';
    document.documentElement.append(mirror);
  }
  for (const k of MIRRORED) mirror.style[k] = cs[k];
  mirror.style.width = `${width}px`;
  mirror.textContent = `${text}​`;
  const node = mirror.firstChild!,
    o = mirror.getBoundingClientRect();
  const n = text.length + 1,
    xs = new Float32Array(n),
    ys = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const rects = rangeOf(node, i, i + 1).getClientRects();
    const r = rects[rects.length - 1];
    if (!r) {
      xs[i] = i ? xs[i - 1] : 0;
      ys[i] = i ? ys[i - 1] : 0;
    } else {
      xs[i] = r.left - o.left;
      ys[i] = r.top - o.top;
    }
  }
  return [xs, ys];
}

export function textarea(
  el: HTMLTextAreaElement,
  cs: CSSStyleDeclaration,
  g: Geometry,
  color: Ink,
  base: Ink,
  epoch: number,
): Paint {
  const { pitch: p, rect, anchor: a } = g;
  const font = fontOf(cs, p),
    text = el.value || el.placeholder;
  const width = el.clientWidth - num(cs.paddingLeft) - num(cs.paddingRight);
  const key = `${epoch && width}|${font.css}|${p}|${text}`;
  let m = areas.get(el);
  if (!m || m.key !== key) {
    const [x, y] = wrap(text, cs, width);
    areas.set(el, (m = { key, x, y, epoch, lines: [] }));
  }
  // a new epoch may mean another font face behind the same name: lay the characters out again
  if (m.epoch !== epoch) Object.assign(m, { epoch, lines: [] });
  const { x: xs, y: ys, lines } = m;
  const st = el.scrollTop,
    top = rect.top + el.clientTop;
  const ox = a.x(rect.left + el.clientLeft + num(cs.paddingLeft)),
    oy = a.y(top + num(cs.paddingTop)) - snap(st / p);
  const clipY = a.y(top),
    clipH = snap(el.clientHeight / p),
    clipX = a.x(rect.left + el.clientLeft),
    clipW = snap(el.clientWidth / p);
  const c = caretOf(el);
  const bright = parseInk(cs.getPropertyValue('--bowled-bright'), color);
  const lead = Math.round(font.lead);
  const ink = el.value ? color : fade(color, 0.5),
    grip = cs.resize !== 'none';
  return (s, now) => {
    const k = s.clip;
    s.clip = meet(k, { x0: clipX + 1, x1: clipX + clipW - 1, y0: clipY + 1, y1: clipY + clipH - 1 });
    let i = 0;
    for (const ch of text) {
      const y = oy + snap(ys[i] / p);
      if (ch > ' ' && y < s.clip.y1 && y + lead > s.clip.y0)
        drawLine(s, (lines[i] ??= lineOf(ch, font)), ox + snap(xs[i] / p), y, font, ink);
      i += ch.length;
    }
    if (c && c.end > c.start) {
      for (let j = c.start; j < c.end; j++) {
        const x = snap(xs[j] / p),
          same = ys[j + 1] === ys[j];
        invert(s, ox + x, oy + snap(ys[j] / p), same ? snap(xs[j + 1] / p) - x : 3, lead, color, base);
      }
    } else if (c) {
      const j = el.value ? c.start : 0;
      drawCaret(
        s,
        el,
        `${j}|${text.length}`,
        ox + snap(xs[j] / p) - (xs[j] ? 1 : 0),
        oy + snap(ys[j] / p),
        font,
        bright,
        now,
      );
    }
    if (grip)
      for (let i = 0; i < 5; i += 2)
        for (let j = 0; j <= i; j += 2) s.px(g.x + g.w - 3 - j, g.y + g.h - 3 - i + j, fade(color, 0.5));
    s.clip = k;
  };
}
