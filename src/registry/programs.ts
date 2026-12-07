import { builtinPrograms } from '../builtin/programs/index.ts';
import { fromField } from '../core/animation/field.ts';
import type { Field } from '../plugin/field.ts';
import type { ProgramFactory } from '../plugin/program.ts';
import { registry } from '../plugin/registry.ts';
import { fieldOf, fieldRegistry, fields } from './fields.ts';
import { provide } from './install.ts';

export type ProgramName =
  | 'plasma'
  | 'caustics'
  | 'contour'
  | 'tide'
  | 'twinkle'
  | 'pulse'
  | 'fluid'
  | 'smoke'
  | 'water'
  | 'sphere'
  | 'rain'
  | 'life'
  | 'stars'
  | 'spectrum'
  | 'ripples'
  | 'cube'
  | 'blobs'
  | (string & {});

const derived = new WeakMap<Field, ProgramFactory>();

/** One factory per field: `<bowled-anim>` restarts when the factory changes. */
function asProgram(field: Field): ProgramFactory {
  let factory = derived.get(field);
  if (!factory) {
    derived.set(field, (factory = fromField(field)));
  }
  return factory;
}

export const programs: Record<string, ProgramFactory> = {
  ...Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, asProgram(field)])),
  ...builtinPrograms,
};

export const programRegistry = registry(programs);

// what each name got from its field: anything else there belongs to whoever put it
const followed = new Map(Object.keys(fields).map((name) => [name, asProgram(fields[name])]));

// every field is also a program, unless a program of its own holds the name
function follow(name: string): void {
  const current = programRegistry.get(name),
    field = fieldRegistry.get(name);
  if (current && current !== followed.get(name)) return;
  if (!field) return void delete programs[name];
  const factory = asProgram(field);
  followed.set(name, factory);
  programs[name] = factory;
}
fieldRegistry.subscribe(follow);
// undoing a program may free its name, or bring back the picture of a field that has changed
programRegistry.subscribe(follow);

export const programOf = (name: string): ProgramFactory =>
  programRegistry.get(name) ?? programRegistry.get('plasma') ?? asProgram(fieldOf('plasma'));

/** Registers a custom animation program for `<bowled-anim>`. */
export function registerProgram(name: string, factory: ProgramFactory): () => void {
  return programRegistry.add(name, factory);
}

provide('programs', registerProgram);
