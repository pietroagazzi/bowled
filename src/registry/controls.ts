import { builtinControls } from '../builtin/controls/index.ts';
import type { Control } from '../plugin/control.ts';
import { registry } from '../plugin/registry.ts';
import { provide } from './install.ts';

// not exported: the index below would not see a direct write
const controls: Record<string, Control> = { ...builtinControls };

export const controlRegistry = registry(controls);

// when each control was registered: the record keeps a name where it first appeared. Built-ins have none
const stamps = new WeakMap<Control, number>();
let registrations = 0;

// asked for every element on every build: bare tags are a lookup, only selectors are matched
const byTag = new Map<string, Control>();
let bySelector: Control[] = [];

function reindex(): void {
  byTag.clear();
  bySelector = [];
  for (const control of Object.values(controls).sort((a, b) => (stamps.get(a) ?? 0) - (stamps.get(b) ?? 0)))
    if (/^[a-z][a-z0-9-]*$/.test(control.match)) byTag.set(control.match, control);
    else bySelector.push(control);
}
reindex();
controlRegistry.subscribe(reindex);

/** The control that draws an element, if any. */
export function controlOf(el: Element): Control | undefined {
  for (let i = bySelector.length - 1; i >= 0; i--) if (el.matches(bySelector[i].match)) return bySelector[i];
  return byTag.get(el.localName);
}

/**
 * Registers a control. The built-in ones are named after their tag (`img`, `input`, …):
 * taking such a name replaces the built-in altogether.
 */
export function registerControl(name: string, control: Control): () => void {
  // a selector that does not parse must fail here, not on every frame
  if (typeof document !== 'undefined') document.createDocumentFragment().querySelector(control.match);
  stamps.set(control, ++registrations);
  return controlRegistry.add(name, control);
}

provide('controls', registerControl);
