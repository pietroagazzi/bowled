import { image, liveMedia, svg } from './media.ts';
import { input, select } from './input.ts';
import { marker, meter, progress, summary } from './indicators.ts';
import { textarea } from './text.ts';
import type { Control } from '../../plugin/control.ts';

/** Painters for elements whose content is not plain DOM text: media and form controls. */
export const builtinControls: Record<string, Control> = {
  img: {
    match: 'img',
    replaces: true,
    paint: (el, { cs, g, ink }) => image(el as HTMLImageElement, cs, g, ink),
  },
  video: {
    match: 'video',
    replaces: true,
    paint: (el, { cs, g }) => {
      const v = el as HTMLVideoElement;
      return liveMedia(v, v.videoWidth, v.videoHeight, v.readyState >= 2, () => !v.paused && !v.ended, cs, g);
    },
  },
  canvas: {
    match: 'canvas',
    replaces: true,
    paint: (el, { cs, g }) => {
      const c = el as HTMLCanvasElement;
      return liveMedia(c, c.width, c.height, !!c.width && !!c.height, () => c.dataset.bowledLive !== undefined, cs, g);
    },
  },
  svg: {
    match: 'svg',
    replaces: true,
    paint: (el, { cs, g, epoch, invalidate }) => svg(el as SVGSVGElement, g, cs.color, epoch, invalidate),
  },
  input: {
    match: 'input',
    replaces: true,
    paint: (el, { cs, g, ink, base }) => input(el as HTMLInputElement, cs, g, ink, base),
  },
  textarea: {
    match: 'textarea',
    replaces: true,
    paint: (el, { cs, g, ink, base, epoch }) => textarea(el as HTMLTextAreaElement, cs, g, ink, base, epoch),
  },
  select: {
    match: 'select',
    replaces: true,
    paint: (el, { cs, g, ink }) => select(el as HTMLSelectElement, cs, g, ink),
  },
  progress: {
    match: 'progress',
    replaces: true,
    paint: (el, { g, ink }) => progress(el as HTMLProgressElement, g, ink),
  },
  meter: { match: 'meter', replaces: true, paint: (el, { g, ink }) => meter(el as HTMLMeterElement, g, ink) },
  summary: { match: 'summary', paint: (el, { cs, g, ink }) => summary(el, cs, g, ink) },
  li: { match: 'li', paint: (el, { cs, g, ink }) => marker(el as HTMLLIElement, cs, g, ink) },
};
