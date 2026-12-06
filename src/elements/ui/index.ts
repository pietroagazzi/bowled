/**
 * Typed factories. Every one returns the *native* element (or a bowled-* element), ready
 * to be appended: no wrappers, no virtual DOM. The display paints whatever is in the DOM,
 * so the same markup written by hand or by any framework works just as well.
 */

export type { Child, Children, Common, Sized } from './common.ts';
export {
  text,
  heading,
  link,
  badge,
  button,
  icon,
  panel,
  row,
  stack,
  type TextProps,
  type ButtonProps,
} from './content.ts';
export {
  input,
  textarea,
  select,
  checkbox,
  radio,
  toggle,
  slider,
  progress,
  type FieldProps,
  type SelectOption,
  type SelectProps,
  type CheckProps,
  type SliderProps,
} from './form.ts';
export { image, video, type ImageProps } from './media.ts';
export { anim, model, sprite, canvas, marquee, type AnimProps, type ModelProps, type SpriteProps } from './drawing.ts';
