/** Importing this module registers the `<bowled-*>` custom elements. */
import { define } from './base.ts';
import { BowledAnim } from './anim.ts';
import { BowledCanvas } from './canvas.ts';
import { BowledIcon } from './icon.ts';
import { BowledMarquee } from './marquee.ts';
import { BowledSprite } from './sprite.ts';
import { BowledModel } from './model/element.ts';

/** Registers all built-in custom elements under `<${prefix}-*>` (default `'bowled'`). */
export function registerElements(prefix = 'bowled'): void {
  define(`${prefix}-canvas`, BowledCanvas);
  define(`${prefix}-anim`, BowledAnim);
  define(`${prefix}-icon`, BowledIcon);
  define(`${prefix}-marquee`, BowledMarquee);
  define(`${prefix}-sprite`, BowledSprite);
  define(`${prefix}-model`, BowledModel);
}

registerElements();

declare global {
  interface HTMLElementTagNameMap {
    'bowled-canvas': BowledCanvas;
    'bowled-anim': BowledAnim;
    'bowled-icon': BowledIcon;
    'bowled-marquee': BowledMarquee;
    'bowled-sprite': BowledSprite;
    'bowled-model': BowledModel;
  }
}

export { BowledElement, define } from './base.ts';
export { BowledCanvas, type DrawCallback } from './canvas.ts';
export { BowledAnim } from './anim.ts';
export { BowledIcon } from './icon.ts';
export { BowledMarquee } from './marquee.ts';
export { BowledSprite } from './sprite.ts';
export { icons, registerIcon, type IconName } from '../registry/icons.ts';
export { BowledModel, type PickDetail } from './model/element.ts';
export { meshOf, voxels, type Mesh } from './model/mesh.ts';
export { surfaces, registerSurface, type MeshName } from '../registry/surfaces.ts';
export type { ParametricSurface } from '../plugin/paint.ts';
export type { Shade } from './model/raster.ts';
export { programs, registerProgram, type ProgramName } from '../registry/programs.ts';
export { fromField } from '../core/animation/field.ts';
export { eased, type Program, type ProgramFactory } from '../plugin/program.ts';
export * as ui from './ui/index.ts';
