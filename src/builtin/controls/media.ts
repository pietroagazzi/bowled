import { rasterize, PLAIN, type Dither, type ImageStyle } from '../../core/paint/image.ts';
import { fade, type Ink } from '../../core/paint/ink.ts';
import { drawLine, fontOf, lineOf } from '../../core/paint/text.ts';
import type { Geometry } from '../../core/paint/anchor.ts';
import type { Paint } from './common.ts';

/** No CORS, unreadable pixels: CSS shows the element itself through a pixel mask. Set once: it is a DOM mutation. */
function taint(el: HTMLElement): void {
  if (!('bowledTainted' in el.dataset)) el.dataset.bowledTainted = '';
}

function imageStyle(el: HTMLElement | SVGElement, cs: CSSStyleDeclaration): ImageStyle {
  const d = el.dataset,
    pos = cs.objectPosition.split(' ').map((v) => (v.endsWith('%') ? parseFloat(v) / 100 : 0.5));
  const dither = (d.bowledDither ?? 'none') as Dither;
  return {
    dither,
    levels: +(d.bowledLevels ?? 0) || (dither === 'none' ? 256 : 4),
    contrast: +(d.bowledContrast ?? 0) || 1,
    fit: cs.objectFit,
    px: pos[0] ?? 0.5,
    py: pos[1] ?? 0.5,
  };
}

const bitmaps = new WeakMap<Element, { key: string; data: Uint16Array | null }>();

export function image(el: HTMLImageElement, cs: CSSStyleDeclaration, g: Geometry, color: Ink): Paint | null {
  if (!el.complete) return null;
  if (!el.naturalWidth) {
    const font = { ...fontOf(cs, g.pitch), bowled: true, scale: 1, size: 8 },
      alt = lineOf(el.alt, font);
    return (s) => {
      s.frame(g.x, g.y, g.w, g.h, fade(color, 0.4), { dash: 2 });
      drawLine(s, alt, g.x + 4, g.y + 4, font, fade(color, 0.7));
    };
  }
  const style = imageStyle(el, cs);
  const key = `${el.currentSrc}|${g.w}x${g.h}|${style.dither}|${style.levels}|${style.contrast}|${style.fit}|${style.px}|${style.py}`;
  let b = bitmaps.get(el);
  if (!b || b.key !== key) {
    let data: Uint16Array | null = null;
    try {
      data = rasterize(el, el.naturalWidth, el.naturalHeight, g.w, g.h, style);
    } catch {
      taint(el);
    }
    bitmaps.set(el, (b = { key, data }));
  }
  const data = b.data;
  return data && ((s) => s.image(g.x, g.y, g.w, g.h, data));
}

export function liveMedia(
  el: HTMLVideoElement | HTMLCanvasElement,
  sw: number,
  sh: number,
  ok: boolean,
  live: () => boolean,
  cs: CSSStyleDeclaration,
  g: Geometry,
): Paint | null {
  if (!ok) return null;
  const style = imageStyle(el, cs);
  return (s) => {
    try {
      s.image(g.x, g.y, g.w, g.h, rasterize(el, sw, sh, g.w, g.h, style));
      if (live()) s.again(33, true);
    } catch {
      taint(el);
    }
  };
}

const svgs = new WeakMap<Element, { key: string; data: Uint16Array | null }>();

export function svg(
  el: SVGSVGElement,
  g: Geometry,
  color: string,
  epoch: number,
  invalidate: () => void,
): Paint | null {
  const key = `${epoch}|${color}|${g.w}x${g.h}`;
  let b = svgs.get(el);
  if (!b || b.key !== key) {
    const entry = (b = { key, data: b?.data ?? null });
    svgs.set(el, entry);
    const copy = el.cloneNode(true) as SVGSVGElement;
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    copy.setAttribute('width', String(g.w));
    copy.setAttribute('height', String(g.h));
    copy.style.color = color;
    copy.removeAttribute('class');
    const img = new Image();
    img.onload = () => {
      entry.data = rasterize(img, g.w, g.h, g.w, g.h, PLAIN);
      invalidate();
    };
    img.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  }
  const data = b.data;
  return data && data.length === g.w * g.h ? (s) => s.image(g.x, g.y, g.w, g.h, data) : null;
}
