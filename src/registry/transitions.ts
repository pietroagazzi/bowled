import { builtinTransitions } from '../builtin/transitions.ts';
import { registry } from '../plugin/registry.ts';
import type { Transition } from '../plugin/transition.ts';
import { provide } from './install.ts';

export type TransitionName = 'slide-left' | 'slide-right' | 'slide-up' | 'slide-down' | 'zoom' | 'wave' | (string & {});

export const transitions: Record<string, Transition> = { ...builtinTransitions };

export const transitionRegistry = registry(transitions);

/** Registers a custom transition. Where an effect has the same name, the transition is used. */
export function registerTransition(name: string, transition: Transition): () => void {
  return transitionRegistry.add(name, transition);
}

provide('transitions', registerTransition);
