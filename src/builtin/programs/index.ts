import type { ProgramFactory } from '../../plugin/program.ts';
import { fluid, smoke, water, life } from './simulation.ts';
import { sphere, rain, stars, spectrum, ripples, cube, blobs } from './procedural.ts';

export const builtinPrograms: Record<string, ProgramFactory> = {
  fluid,
  smoke,
  water,
  sphere,
  rain,
  life,
  stars,
  spectrum,
  ripples,
  cube,
  blobs,
};
