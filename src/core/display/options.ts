import type { Plugin } from '../../plugin/define.ts';
import type { Effect, Transition } from '../../plugin/transition.ts';
import type { EffectName } from '../../registry/effects.ts';
import type { TransitionName } from '../../registry/transitions.ts';

export interface BowledRuntimeOptions {
  /** Distance between pixel centres in CSS px (snapped to whole device pixels). Default 1. */
  pitch?: number;
  /** Pixel side as a fraction of the pitch, 0-1. Default 0.9. */
  dot?: number;
  /** Pixel shape. Default 'square'. */
  shape?: 'square' | 'round';
  /** Bloom strength. Default 0, which disables it. */
  glow?: number;
  /** Time constant of the pixel response in ms. Default 35; 0 = instant. */
  persistence?: number;
  /** Grey levels of the panel, 2-256. Default 16; 2 is strictly black and white. Shades in between are dithered. */
  tones?: number;
  /** A lamp that follows the pointer and the focus, leaving the rest in half-light. Default false. */
  light?: boolean | LightOptions;
  /** Spawn a pixel ripple on pointer press. Default true; `data-bowled-ripple="off"` opts one element out. */
  ripple?: boolean;
  /** Passed to `use`. Registries are shared by the whole page, so `destroy()` leaves them installed. */
  plugins?: Plugin[];
}

export interface BowledOptions extends BowledRuntimeOptions {
  /** Power-on effect or transition for the whole display, or false. Default 'iris'. */
  boot?: EffectName | TransitionName | Effect | Transition | false;
  /** Default 1100 ms. */
  bootDuration?: number;
  /** Choose a renderer at creation. Default 'auto'. */
  renderer?: 'auto' | 'webgl' | '2d';
  /** Adopt the base stylesheet automatically. Default true. */
  styles?: boolean;
}

export interface LightOptions {
  /** Radius in OLED pixels. Default 180. */
  radius?: number;
  /** Light left outside the lamp, 0-1. Default 0.6. */
  ambient?: number;
}

export interface AnimateOptions {
  /** Default: the transition's own, or 700. */
  duration?: number;
  /** Milliseconds before the effect starts. Default 0. */
  delay?: number;
  /** Play backwards (pixels switch off). */
  reverse?: boolean;
  /** Viewport point it starts from (`iris`, `ink`, `zoom`). Default: the centre. */
  from?: [clientX: number, clientY: number];
}
