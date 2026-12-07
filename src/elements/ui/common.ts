import type { EffectName } from '../../registry/effects.ts';
import type { TransitionName } from '../../registry/transitions.ts';

export type Child = Node | string | number | null | undefined | false;
export type Children = Child | Child[];
export type Tags = HTMLElementTagNameMap;
export type Attrs = Record<string, string | number | boolean | undefined>;

export const list = (c: Children): Child[] => (Array.isArray(c) ? c : [c]);

export interface Common {
  id?: string;
  class?: string;
  style?: Partial<CSSStyleDeclaration>;
  /** Reveal effect when the element first scrolls into view. */
  enter?: EffectName | TransitionName;
  /** Milliseconds before `enter` starts. */
  delay?: number;
  /** Duration of `enter` in milliseconds. */
  duration?: number;
  busy?: boolean;
  /** Leaves this subtree to the browser instead of painting it on the lattice. */
  ignore?: boolean;
  /** The press ripple: `true` adds it to non-button elements, `false` removes it from buttons. */
  ripple?: boolean;
  /** Full light instead of text's half-light. */
  bright?: boolean;
  /** Half-light text/surface. */
  dim?: boolean;
  onClick?: (e: MouseEvent) => void;
  attrs?: Record<string, string>;
}

export function h<K extends keyof Tags>(
  tag: K,
  c: Common,
  cls: string,
  props: Partial<Tags[K]>,
  a?: Attrs,
  ...kids: Child[]
): Tags[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v !== undefined) (el as unknown as Record<string, unknown>)[k] = v;
  if (c.id) el.id = c.id;
  const names = [cls, c.bright && 'bowled-bright', c.dim && 'bowled-dim', c.class].filter(Boolean).join(' ');
  if (names) el.className = names;
  if (c.style) Object.assign(el.style, c.style);
  if (c.enter) el.dataset.bowledEnter = c.enter;
  if (c.delay !== undefined) el.dataset.bowledDelay = String(c.delay);
  if (c.duration !== undefined) el.dataset.bowledDuration = String(c.duration);
  if (c.busy) el.setAttribute('aria-busy', 'true');
  if (c.ignore) el.setAttribute('data-bowled-ignore', '');
  if (c.ripple !== undefined) el.setAttribute('data-bowled-ripple', c.ripple ? '' : 'off');
  if (c.onClick) (el as HTMLElement).addEventListener('click', c.onClick);
  for (const map of [c.attrs, a])
    if (map)
      for (const [k, v] of Object.entries(map))
        if (v !== undefined && v !== false) el.setAttribute(k, v === true ? '' : String(v));
  el.append(
    ...kids
      .filter((k): k is Node | string | number => k !== null && k !== undefined && k !== false)
      .map((k) => (typeof k === 'number' ? String(k) : k)),
  );
  return el;
}

/** Props shared by the elements that draw their own pixels. */
export interface Sized extends Common {
  cols?: number;
  rows?: number;
  label?: string;
}
export const sized = (p: Sized) => ({ cols: p.cols, rows: p.rows, label: p.label });
