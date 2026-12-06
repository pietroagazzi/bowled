/** What a pack of assets is written against: no registries and no built-ins behind it. */
export { definePlugin, type Plugin } from './define.ts';
export { defineControl, type Control, type ControlContext, type ControlPaint } from './control.ts';
export {
  defineEffect,
  defineTransition,
  type Effect,
  type Transition,
  type TransitionInfo,
  type TransitionFrame,
} from './transition.ts';
export { perPixel, type Field, type FieldFrame } from './field.ts';
export { eased, type Program, type ProgramFactory } from './program.ts';
export type { PaintInfo, ParametricSurface, PointerInfo } from './paint.ts';
export type { Surface } from '../core/paint/surface.ts';
export type { Geometry } from '../core/paint/anchor.ts';
export type { Region } from '../shared/region.ts';
export { ink, fade, mix, luma, BLACK, WHITE, type Ink } from '../core/paint/ink.ts';
export { hash, sin } from '../shared/math.ts';
