import { h, type Child, type Common, type Tags } from './common.ts';

export interface FieldProps extends Common {
  value?: string;
  placeholder?: string;
  name?: string;
  label?: string;
  required?: boolean;
  disabled?: boolean;
  onInput?: (value: string, e: Event) => void;
}

const textField = <K extends 'input' | 'textarea'>(tag: K, p: FieldProps, extra: Partial<Tags[K]>): Tags[K] => {
  const el = h(
    tag,
    p,
    '',
    { value: p.value, placeholder: p.placeholder, name: p.name, required: p.required, disabled: p.disabled, ...extra },
    { 'aria-label': p.label },
  );
  if (p.onInput) el.addEventListener('input', (e) => p.onInput!(el.value, e));
  return el;
};

export const input = (
  p: FieldProps & { type?: 'text' | 'search' | 'url' | 'tel' | 'password' | 'email' | 'number' } = {},
): HTMLInputElement => textField('input', p, { type: p.type ?? 'text' });

export const textarea = (p: FieldProps & { rows?: number } = {}): HTMLTextAreaElement =>
  textField('textarea', p, { rows: p.rows });

export type SelectOption = string | { value: string; label: string; disabled?: boolean; selected?: boolean };

export interface SelectProps extends Common {
  value?: string;
  name?: string;
  label?: string;
  required?: boolean;
  disabled?: boolean;
  multiple?: boolean;
  onChange?: (value: string, e: Event) => void;
}

export const select = (options: SelectOption[], p: SelectProps = {}): HTMLSelectElement => {
  const el = h(
    'select',
    p,
    '',
    { name: p.name, required: p.required, disabled: p.disabled, multiple: p.multiple },
    { 'aria-label': p.label },
    ...options.map((o) => {
      if (typeof o === 'string') return new Option(o);
      const opt = new Option(o.label, o.value, o.selected, o.selected);
      if (o.disabled) opt.disabled = true;
      return opt;
    }),
  );
  if (p.value !== undefined) el.value = p.value;
  if (p.onChange) el.addEventListener('change', (e) => p.onChange!(el.value, e));
  return el;
};

export interface CheckProps extends Common {
  checked?: boolean;
  name?: string;
  value?: string;
  disabled?: boolean;
  onChange?: (checked: boolean, e: Event) => void;
}

function check(type: 'checkbox' | 'radio', role: string | undefined, label: Child, p: CheckProps): HTMLLabelElement {
  const el = h(
    'input',
    {},
    '',
    { type, checked: p.checked, name: p.name, value: p.value ?? 'on', disabled: p.disabled },
    { role },
  );
  if (p.onChange) el.addEventListener('change', (e) => p.onChange!(el.checked, e));
  return h('label', p, 'bowled-field', {}, undefined, el, h('span', {}, '', {}, undefined, label));
}

export const checkbox = (label: Child, p: CheckProps = {}): HTMLLabelElement => check('checkbox', undefined, label, p);
export const radio = (label: Child, p: CheckProps = {}): HTMLLabelElement => check('radio', undefined, label, p);
/** An accessible on/off switch (`<input type=checkbox role=switch>`). */
export const toggle = (label: Child, p: CheckProps = {}): HTMLLabelElement => check('checkbox', 'switch', label, p);

export interface SliderProps extends Common {
  min?: number;
  max?: number;
  step?: number;
  value?: number;
  label?: string;
  onInput?: (value: number, e: Event) => void;
}

export const slider = (p: SliderProps = {}): HTMLInputElement => {
  const el = h('input', p, '', { type: 'range' }, { min: p.min, max: p.max, step: p.step, 'aria-label': p.label });
  el.value = String(p.value ?? p.min ?? 0);
  if (p.onInput) el.addEventListener('input', (e) => p.onInput!(el.valueAsNumber, e));
  return el;
};

/** Determinate with `value` (0-1), indeterminate without. */
export const progress = (p: Common & { value?: number; label?: string } = {}): HTMLProgressElement =>
  h('progress', p, '', {}, { max: 1, value: p.value, 'aria-label': p.label });
