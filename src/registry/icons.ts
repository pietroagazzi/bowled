import { builtinIcons } from '../builtin/icons.ts';
import { registry } from '../plugin/registry.ts';
import { provide } from './install.ts';

export type IconName =
  | 'check'
  | 'close'
  | 'plus'
  | 'minus'
  | 'menu'
  | 'search'
  | 'heart'
  | 'star'
  | 'play'
  | 'pause'
  | 'stop'
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'home'
  | 'user'
  | 'gear'
  | 'bell'
  | 'mail'
  | 'lock'
  | 'wifi'
  | 'battery'
  | 'sun'
  | 'moon'
  | 'bolt'
  | 'warning'
  | 'info'
  | 'download'
  | 'upload'
  | 'trash'
  | 'edit'
  | 'music'
  | 'eye'
  | 'clock'
  | 'camera'
  | (string & {});

export const icons: Record<string, string> = { ...builtinIcons };

export const iconRegistry = registry(icons);

// keyed by the picture, not the name: an overridden icon cannot be served stale
const parsed = new Map<string, number[]>();

export function iconRows(name: string): number[] | null {
  const hex = iconRegistry.get(name);
  if (!hex) return null;
  let rows = parsed.get(hex);
  if (!rows) parsed.set(hex, (rows = hex.match(/../g)!.map((b) => parseInt(b, 16))));
  return rows;
}

/** Adds an icon from 8 rows of `#` / `.` art. */
export function registerIcon(name: string, art: string[]): () => void {
  return iconRegistry.add(
    name,
    art
      .map((row) =>
        parseInt(row.padEnd(8, '.').replace(/[^#]/g, '0').replace(/#/g, '1'), 2).toString(16).padStart(2, '0'),
      )
      .join(''),
  );
}

provide('icons', registerIcon);
