import { builtinSurfaces } from '../builtin/surfaces.ts';
import { registry } from '../plugin/registry.ts';
import type { ParametricSurface } from '../plugin/paint.ts';
import { provide } from './install.ts';

export type MeshName = 'sphere' | 'cube' | 'torus' | 'knot' | 'bloom' | 'shell' | 'moebius' | (string & {});

export const surfaces: Record<string, ParametricSurface> = { ...builtinSurfaces };

export const surfaceRegistry = registry(surfaces);

export const surfaceOf = (name: string): ParametricSurface =>
  surfaceRegistry.get(name) ?? surfaceRegistry.get('sphere') ?? builtinSurfaces.sphere;

/** Registers a custom parametric surface for `<bowled-model>`. */
export function registerSurface(name: string, surface: ParametricSurface): () => void {
  return surfaceRegistry.add(name, surface);
}

provide('surfaces', registerSurface);
