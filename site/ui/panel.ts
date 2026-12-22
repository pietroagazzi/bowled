/** The one panel of the page, what answers to the pointer on it, and how the page scrolls. */
import { createBowled, gray } from '../../src/index.ts';
import { createZones } from '../../src/interact/index.ts';
import { createScroll, Scene as ScrollScene } from '../../src/scroll/index.ts';

/** Coarse enough for the dots to be seen, finer where the screen would hold too few letters. */
export const oled = createBowled(document.body, {
  get pitch() {
    // Re-evaluate on rotation. Leave room for the 128-column demo and its frame and margins.
    const w = document.documentElement.clientWidth,
      pitch = w <= 480 || innerHeight <= 500 ? 2 : w > 2200 ? 5 : 3;
    return Math.min(pitch, Math.floor((w * devicePixelRatio) / 158) / devicePixelRatio);
  },
  shape: 'round',
});
oled.setTextWrap(false);

export const zones = createZones(oled);
export const page = createScroll(oled, { zones });

export const DIM = gray(165);
export const FAINT = gray(70);

/** Nothing moves on its own when this matches; what the visitor sets in motion still does. */
export const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** A scene of this page, which the ball rolls over. */
export abstract class Scene extends ScrollScene {
  /** Where the ball goes when nobody is throwing it. */
  readonly rest: { x: number; y: number } | null = null;
}

export const margin = (w: number): number => (w < 200 ? 6 : 14);
export const isWide = (w: number): boolean => w >= 250;
