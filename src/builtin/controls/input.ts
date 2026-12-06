import { fade, type Ink } from '../../core/paint/ink.ts';
import { snap, type Geometry } from '../../core/paint/anchor.ts';
import { drawLine, fontOf, lineOf } from '../../core/paint/text.ts';
import { textField } from './text.ts';
import { num, type Paint } from './common.ts';

const TEXTUAL = new Set(['text', 'search', 'url', 'tel', 'password', 'email', 'number']);

export function input(el: HTMLInputElement, cs: CSSStyleDeclaration, g: Geometry, color: Ink, base: Ink): Paint | null {
  switch (el.type) {
    case 'checkbox':
      return el.getAttribute('role') === 'switch' ? toggle(el, g, color) : checkbox(el, g, color);
    case 'radio':
      return radio(el, g, color);
    case 'range':
      return range(el, g, color);
    case 'submit':
    case 'reset':
    case 'button':
      return inputButton(el, cs, g, color);
    case 'hidden':
      return null;
    default:
      return TEXTUAL.has(el.type) ? textField(el, cs, g, color, base) : null;
  }
}

const CHECK = [0b00001, 0b00011, 0b10110, 0b11100, 0b01000];

function checkbox(el: HTMLInputElement, { x, y, w, h }: Geometry, color: Ink): Paint {
  return (s) => {
    s.frame(x, y, w, h, color, { radius: 2 });
    if (el.indeterminate) s.rect(x + 2, y + (h >> 1), w - 4, 1, color);
    else if (el.checked) s.bits(x + ((w - 5) >> 1), y + ((h - 5) >> 1), CHECK, 5, color);
  };
}

function inputButton(el: HTMLInputElement, cs: CSSStyleDeclaration, g: Geometry, color: Ink): Paint {
  const { x, y, w, h } = g;
  const font = fontOf(cs, g.pitch),
    label = el.value || (el.type === 'submit' ? 'Submit' : el.type === 'reset' ? 'Reset' : '');
  const line = lineOf(label, font),
    tw = line.offsets.at(-1)!,
    vw = font.bowled && tw > 0 ? tw - font.scale : tw,
    dy = font.bowled ? (h - 13 * font.scale) >> 1 : (h - Math.round(font.lead)) >> 1;
  return (s) => drawLine(s, line, x + Math.round((w - vw) / 2), y + dy, font, color);
}

function radio(el: HTMLInputElement, { x, y, w, h }: Geometry, color: Ink): Paint {
  return (s) => {
    s.frame(x, y, w, h, color, { radius: w >> 1 });
    if (el.checked) s.fill(x + 2, y + 2, w - 4, h - 4, color, { radius: (w - 4) >> 1, shade: 0.5 });
  };
}

function range(el: HTMLInputElement, { x, y, w, h }: Geometry, color: Ink): Paint {
  const min = num(el.min),
    max = el.max === '' ? 100 : num(el.max);
  const k = max > min ? (el.valueAsNumber - min) / (max - min) : 0;
  return (s) => {
    const tx = Math.round(k * (w - 5)),
      my = y + (h >> 1);
    for (let i = 0; i < w; i++)
      if (i < tx - 1 || (i > tx + 5 && i % 2 === 0)) s.px(x + i, my, fade(color, i < tx ? 1 : 0.4));
    s.fill(x + tx, y, 5, h, color, { radius: 2, shade: 0.6 });
  };
}

function toggle(el: HTMLInputElement, { x, y, w, h }: Geometry, color: Ink): Paint {
  return (s) => {
    const r = h >> 1;
    s.frame(x, y, w, h, color, { radius: r });
    if (el.checked) s.fill(x + 2, y + 2, w - 4, h - 4, fade(color, 0.34), { radius: r, shade: 0.7 });
    s.fill(el.checked ? x + w - h + 2 : x + 2, y + 2, h - 4, h - 4, el.checked ? color : fade(color, 0.6), {
      radius: r,
    });
  };
}

const CHEVRON = [0b1000001, 0b0100010, 0b0010100, 0b0001000];

export function select(el: HTMLSelectElement, cs: CSSStyleDeclaration, g: Geometry, color: Ink): Paint {
  const font = fontOf(cs, g.pitch);
  const label = lineOf(el.selectedOptions[0]?.label ?? '', font);
  const x = g.x + snap((num(cs.paddingLeft) + num(cs.borderLeftWidth)) / g.pitch);
  const y = g.y + ((g.h - Math.round(font.lead)) >> 1) + (font.scale - 1);
  return (s) => {
    const k = s.clip;
    s.clip = { ...k, x1: Math.min(k.x1, g.x + g.w - 13) };
    drawLine(s, label, x, y, font, color);
    s.clip = k;
    s.bits(g.x + g.w - 11, g.y + ((g.h - 4) >> 1), CHEVRON, 7, color);
  };
}
