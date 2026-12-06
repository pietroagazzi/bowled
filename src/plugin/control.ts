import type { Geometry } from '../core/paint/anchor.ts';
import type { Ink } from '../core/paint/ink.ts';
import type { Surface } from '../core/paint/surface.ts';
import type { PointerInfo } from './paint.ts';

/** Draws a control on the display's surface, in lattice cells: its box is `g.x, g.y, g.w, g.h`. */
export type ControlPaint = (s: Surface, now: number) => void;

/** What a control knows about its element when the page is read. */
export interface ControlContext {
  cs: CSSStyleDeclaration;
  g: Geometry;
  /** The element's text colour. */
  ink: Ink;
  /** The display's own ink, for what must not follow the element's colour. */
  base: Ink;
  /** Grows when layout may have changed: whatever was measured before is stale. */
  epoch: number;
  /** Asks for the page to be read again, when something has finished loading. */
  invalidate: () => void;
  /** The pointer, in cells from the element's corner, at the time of the call. */
  pointer: () => PointerInfo;
}

/** Draws the content of elements that are not plain DOM text. */
export interface Control {
  /**
   * A CSS selector. A selector wins over a bare tag name; among equals, the one whose
   * name was registered last.
   */
  match: string;
  /** The painting stands for the whole content: the element's children are not drawn. */
  replaces?: boolean;
  /**
   * Called each time the page is read, for what is on screen: measure here, and return
   * what to draw on every frame, or null for nothing.
   */
  paint(el: Element, context: ControlContext): ControlPaint | null;
}

/** Types a control where it is written. */
export const defineControl = (control: Control): Control => control;
