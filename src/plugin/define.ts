import type { Control } from './control.ts';
import type { Effect, Transition } from './transition.ts';
import type { Field } from './field.ts';
import type { ProgramFactory } from './program.ts';
import type { ParametricSurface } from './paint.ts';

/** Assets shipped together. It is only data: nothing is registered until the app calls `use`. */
export interface Plugin {
  /** Told in error messages. */
  name: string;
  effects?: Record<string, Effect>;
  /** Used like effects; where an effect has the same name, the transition is used. */
  transitions?: Record<string, Transition>;
  fields?: Record<string, Field>;
  /** For `<bowled-anim>`, once `@agazzipietro/bowled/elements` is loaded. */
  programs?: Record<string, ProgramFactory>;
  /** For `<bowled-model>`, once `@agazzipietro/bowled/elements` is loaded. */
  surfaces?: Record<string, ParametricSurface>;
  /** 8 rows of `#` / `.` art, for `<bowled-icon>`, once `@agazzipietro/bowled/elements` is loaded. */
  icons?: Record<string, string[]>;
  /** Painters for the elements their `match` selects. */
  controls?: Record<string, Control>;
}

/** Types a plugin where it is written, so that a misspelled kind does not go unnoticed. */
export const definePlugin = (plugin: Plugin): Plugin => plugin;
