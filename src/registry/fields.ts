import { builtinFields } from '../builtin/fields.ts';
import type { Field } from '../plugin/field.ts';
import { registry } from '../plugin/registry.ts';

export type FieldName = 'plasma' | 'caustics' | 'contour' | 'tide' | 'twinkle' | 'pulse' | (string & {});

export const fields: Record<string, Field> = { ...builtinFields };

export const fieldRegistry = registry(fields);

export const fieldOf = (name: string): Field =>
  fieldRegistry.get(name) ?? fieldRegistry.get('plasma') ?? builtinFields.plasma;

/** Registers a custom animation field. */
export function registerField(name: string, field: Field): () => void {
  return fieldRegistry.add(name, field);
}
