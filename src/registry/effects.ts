import { builtinEffects } from '../builtin/effects.ts';
import { defineEffect, type Effect } from '../plugin/transition.ts';
import { registry } from '../plugin/registry.ts';

export type EffectName = 'dissolve' | 'wipe' | 'diagonal' | 'iris' | 'ink' | 'rain' | 'glitch' | 'fade' | (string & {});

export const effects: Record<string, Effect> = { ...builtinEffects };

export const effectRegistry = registry(effects);

export const effectOf = (name: string): Effect =>
  effectRegistry.get(name) ?? effectRegistry.get('dissolve') ?? builtinEffects.dissolve;

/** Registers a custom reveal effect (with optional front softness, default 0.12). */
export function registerEffect(name: string, effect: Effect, soft?: number): () => void {
  // a copy carries the softness: the same function may be registered elsewhere with another
  return effectRegistry.add(name, soft === undefined ? effect : defineEffect({ delay: effect, soft }));
}
