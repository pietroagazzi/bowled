import type { Dither } from '../../core/paint/image.ts';
import { h, type Common, type Tags } from './common.ts';

export interface ImageProps extends Common {
  /** Size in OLED pixels. */
  cols?: number;
  rows?: number;
  dither?: Dither;
  levels?: number;
  /** Above 1 deepens shadows and lifts lights. */
  contrast?: number;
  fit?: 'fill' | 'cover' | 'contain';
}

const px = (n?: number) => (n === undefined ? '' : `calc(var(--bowled-px)*${n})`);

const media = <K extends 'img' | 'video'>(tag: K, p: ImageProps, props: Partial<Tags[K]>): Tags[K] =>
  h(
    tag,
    { ...p, style: { width: px(p.cols), height: px(p.rows), objectFit: p.fit ?? 'cover', ...p.style } },
    '',
    props,
    { 'data-bowled-dither': p.dither, 'data-bowled-levels': p.levels, 'data-bowled-contrast': p.contrast },
  );

export const image = (src: string, alt: string, p: ImageProps = {}): HTMLImageElement => {
  const el = media('img', p, { alt, crossOrigin: /^https?:/.test(src) ? 'anonymous' : undefined });
  el.src = src;
  return el;
};

export const video = (src: string, p: ImageProps = {}): HTMLVideoElement =>
  media('video', p, { src, muted: true, loop: true, autoplay: true, playsInline: true });
