import type { Plugin } from '../plugin/define.ts';
import { registerEffect } from './effects.ts';
import { registerField } from './fields.ts';

type Kind = Exclude<keyof Plugin, 'name'>;
type Assets<K extends Kind> = NonNullable<Plugin[K]>[string];
type Add<K extends Kind> = (name: string, asset: Assets<K>) => () => void;

// in installing order: fields first, so that a program of the same name wins over the field's own
const KINDS: Kind[] = ['effects', 'transitions', 'fields', 'programs', 'surfaces', 'icons', 'controls'];

// the other kinds arrive with their registries, so that no entry carries assets it does not use
const adders: { [K in Kind]?: Add<K> } = { effects: registerEffect, fields: registerField };

const installed = new Map<Plugin, { undos: (() => void)[]; remove: () => void }>();

function install(plugin: Plugin, kind: Kind, undos: (() => void)[]): void {
  const add = adders[kind] as Add<Kind> | undefined;
  if (!add) return;
  for (const [name, asset] of Object.entries(plugin[kind] ?? {})) undos.push(add(name, asset));
}

/**
 * Registers everything a plugin carries; the returned function takes it all back.
 * Installing the same object again changes nothing.
 */
export function use(plugin: Plugin): () => void {
  const known = installed.get(plugin);
  if (known) return known.remove;
  const unknown = Object.keys(plugin).filter((key) => key !== 'name' && !KINDS.includes(key as Kind));
  // a pack written for a newer version must not lose assets silently
  if (unknown.length) throw new TypeError(`bowled: plugin "${plugin.name}" has unknown keys: ${unknown.join(', ')}`);

  const undos: (() => void)[] = [];
  const remove = () => {
    if (installed.get(plugin)?.remove !== remove) return;
    installed.delete(plugin);
    for (let i = undos.length - 1; i >= 0; i--) undos[i]();
  };
  installed.set(plugin, { undos, remove });
  try {
    for (const kind of KINDS) install(plugin, kind, undos);
  } catch (error) {
    remove();
    throw error;
  }
  return remove;
}

/** Called by a registry as it loads: plugins already in use hand over what they were holding for it. */
export function provide<K extends Kind>(kind: K, add: Add<K>): void {
  (adders as Record<Kind, unknown>)[kind] = add;
  for (const [plugin, { undos, remove }] of installed) {
    try {
      install(plugin, kind, undos);
    } catch (error) {
      // one bad plugin must not stop the elements from loading
      remove();
      console.error(`bowled: plugin "${plugin.name}" removed`, error);
    }
  }
}
