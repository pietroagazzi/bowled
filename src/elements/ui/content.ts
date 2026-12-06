import type { IconName } from '../../registry/icons.ts';
import { h, list, type Common, type Tags, type Child, type Children } from './common.ts';

export const icon = (name: IconName, p: Common & { size?: number; label?: string } = {}): Tags['bowled-icon'] =>
  h('bowled-icon', p, '', {}, { name, size: p.size, label: p.label });

export interface ButtonProps extends Common {
  variant?: 'outline' | 'solid' | 'ghost';
  icon?: IconName;
  type?: 'button' | 'submit' | 'reset';
  disabled?: boolean;
}

export const button = (label: Child, p: ButtonProps = {}): HTMLButtonElement =>
  h(
    'button',
    p,
    p.variant && p.variant !== 'outline' ? `bowled-${p.variant}` : '',
    { type: p.type ?? 'button', disabled: p.disabled ?? false },
    undefined,
    p.icon && icon(p.icon),
    p.icon && label ? ' ' : null,
    label,
  );

export interface TextProps extends Common {
  size?: 1 | 2 | 3 | 4 | 6;
  bold?: boolean;
  mono?: boolean;
}

export const text = (content: Children, p: TextProps = {}): HTMLParagraphElement =>
  h(
    'p',
    { ...p, style: { ...(p.bold ? { fontWeight: '700' } : {}), ...p.style } },
    [p.size && `bowled-x${p.size}`, p.mono && 'bowled-mono'].filter(Boolean).join(' '),
    {},
    undefined,
    ...list(content),
  );

export const heading = (level: 1 | 2 | 3 | 4 | 5 | 6, content: Child, p: Common = {}): HTMLHeadingElement =>
  h(`h${level}`, p, '', {}, undefined, content);

export const link = (content: Child, href: string, p: Common = {}): HTMLAnchorElement =>
  h('a', p, '', { href }, undefined, content);

export const badge = (label: Child, p: Common = {}): HTMLSpanElement =>
  h('span', p, 'bowled-badge', {}, undefined, label);

export const panel = (kids: Children, p: Common = {}): HTMLElement =>
  h('section', p, 'bowled-panel', {}, undefined, ...list(kids));
export const row = (kids: Children, p: Common = {}): HTMLDivElement =>
  h('div', p, 'bowled-row', {}, undefined, ...list(kids));
export const stack = (kids: Children, p: Common = {}): HTMLDivElement =>
  h('div', p, 'bowled-stack', {}, undefined, ...list(kids));
