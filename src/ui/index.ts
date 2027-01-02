/** Form controls: native elements that nobody sees, over the panel, drawn in its pixels. */
import type { Bowled } from '../bowled.ts';
import { BLACK, INVERSE, WHITE, gray, type Color } from '../color.ts';
import { LINE } from '../font/glyphs.ts';
import { Surface } from '../surface.ts';
import { EM, FAMILY, prepare, widthOf } from './font.ts';

/** What every control can be drawn from. */
export interface ControlState {
  label: string;
  /** To be made visible: for a checkbox or a button, only when it is reached from the keyboard. */
  focused: boolean;
  disabled: boolean;
}

/** Columns from the left edge of the control. */
export interface Span {
  x: number;
  w: number;
}

export interface TextFieldState extends ControlState {
  value: string;
  placeholder: string;
  /** Where the text starts, to be respected: it is where the browser has it. Negative once it scrolls. */
  x: number;
  /** The column of the caret, `null` when it is not to be seen. */
  caret: number | null;
  selection: Span | null;
  /** What an input method is still working on. */
  composing: Span | null;
}

export interface CheckboxState extends ControlState {
  checked: boolean;
}

export interface ButtonState extends ControlState {
  pressed: boolean;
}

export interface ControlOptions<State> {
  /** In OLED pixels, from the top left of the panel. */
  x: number;
  y: number;
  w?: number;
  h?: number;
  /** Read out by screen readers. A checkbox and a button also show it. */
  label: string;
  hidden?: boolean;
  disabled?: boolean;
  /** Draws the control in place of the default look, on a black surface of its size. */
  draw?(surface: Surface, state: State): void;
}

export interface TextFieldOptions extends ControlOptions<TextFieldState> {
  w: number;
  value?: string;
  /** Shown while the field is empty. */
  placeholder?: string;
  maxLength?: number;
}

export interface CheckboxOptions extends ControlOptions<CheckboxState> {
  checked?: boolean;
}

export type ButtonOptions = ControlOptions<ButtonState>;

/** `x`, `y`, `w` and `h` may change at any time, and are followed at the next `draw()`. */
export interface Control {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  /** Neither drawn nor reachable, by the pointer or from the keyboard. */
  hidden: boolean;
  disabled: boolean;
  focus(): void;
  destroy(): void;
}

export interface TextField extends Control {
  /** For what is not covered here, such as `inputMode`, `autocomplete` or `keydown`. Its `type` has to stay `text`. */
  readonly element: HTMLInputElement;
  value: string;
  /** The user changed the value. Returns the function that stops listening. */
  on(type: 'input', listener: (value: string) => void): () => void;
}

export interface Checkbox extends Control {
  readonly element: HTMLInputElement;
  checked: boolean;
  /** The user changed it. Returns the function that stops listening. */
  on(type: 'input', listener: (checked: boolean) => void): () => void;
}

export interface Button extends Control {
  readonly element: HTMLButtonElement;
  /** Clicked, tapped, or pressed from the keyboard. Returns the function that stops listening. */
  on(type: 'press', listener: () => void): () => void;
}

export interface UI {
  /** Controls are reached with Tab in the order they are added. */
  textField(options: TextFieldOptions): TextField;
  checkbox(options: CheckboxOptions): Checkbox;
  button(options: ButtonOptions): Button;
  /** Draws every control, before `display()`. The caret blinks if given the time of `loop()`. */
  draw(time?: number): void;
  /**
   * Something the controls show has changed through the user: value, focus, selection or press. For a
   * panel drawn without a `loop()`. Called once per frame at most. Returns the function that stops listening.
   */
  on(type: 'change', listener: () => void): () => void;
  destroy(): void;
}

/** Columns between the edges of a text field and its text. */
const LEFT = 4,
  RIGHT = 3,
  BOX = 11,
  BLINK = 530,
  DIM = gray(110);

const em = (pixels: number) => `${pixels / EM}em`;

/** Set on each element and important, as no rule of the page may move or show these. */
const important = (css: string) => css.replaceAll(';', '!important;');

const LAYER = important(
  'position:absolute;overflow:clip;pointer-events:none;margin:0;padding:0;border:0;transform:none;' +
    '-webkit-text-size-adjust:none;text-size-adjust:none;',
);
const NATIVE = important(
  'position:absolute;box-sizing:border-box;min-width:0;min-height:0;max-width:none;max-height:none;margin:0;' +
    'padding:0;border:0;border-radius:0;outline:0;background:none;box-shadow:none;opacity:1;color:transparent;' +
    '-webkit-text-fill-color:transparent;caret-color:transparent;-webkit-appearance:none;appearance:none;' +
    'forced-color-adjust:none;pointer-events:auto;touch-action:manipulation;transform:none;transition:none;' +
    `font:400 1em ${FAMILY},monospace;letter-spacing:0;word-spacing:0;text-transform:none;text-indent:0;` +
    'text-align:left;text-shadow:none;direction:ltr;',
);
const TEXT = important(`padding:0 ${em(RIGHT)} 0 ${em(LEFT)};-webkit-user-select:text;user-select:text;`);

/** What cannot be set on an element. */
const CSS = important(`.bowled-ui>*{cursor:pointer;}.bowled-ui>.bowled-text{cursor:text;}
.bowled-ui>:disabled{cursor:default;}.bowled-ui>::placeholder{color:transparent;}
.bowled-ui>::selection{background:transparent;color:transparent;}`);

/** In em: an OLED pixel is 1/16. */
function move({ style }: HTMLElement, box: Record<string, string>): void {
  for (const name in box) style.setProperty(name, box[name], 'important');
}

let sheet: CSSStyleSheet | undefined;

/** A sheet made by script is accepted even where the page forbids inline styles. */
function style(root: Document | ShadowRoot): void {
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
  }
  if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
}

const ink = ({ disabled }: ControlState): Color => (disabled ? DIM : WHITE);

/** One pixel thick, two with the focus. */
function frame(surface: Surface, w: number, h: number, focused: boolean, color: Color, x = 0, y = 0): void {
  surface.drawRect(x, y, w, h, color);
  if (focused) surface.drawRect(x + 1, y + 1, w - 2, h - 2, color);
}

function drawTextField(surface: Surface, state: TextFieldState): void {
  const { width: w, height: h } = surface,
    { value, placeholder, x, caret, selection, composing } = state,
    top = (h - LINE) >> 1;
  surface.drawText(value || placeholder, x, top, { color: value ? ink(state) : DIM });
  if (composing) surface.drawFastHLine(composing.x, top + LINE - 1, composing.w - 1, WHITE);
  // from the gap before the first letter to the one after the last
  if (selection) surface.fillRect(selection.x - 1, top, selection.w + 1, LINE, INVERSE);
  if (caret !== null) surface.drawFastVLine(caret, top, LINE, WHITE);
  // the text that scrolled past the edges
  surface.fillRect(0, 0, LEFT - 1, h, BLACK).fillRect(w - RIGHT, 0, RIGHT, h, BLACK);
  frame(surface, w, h, state.focused, ink(state));
}

function drawCheckbox(surface: Surface, state: CheckboxState): void {
  const top = (surface.height - BOX) >> 1;
  frame(surface, BOX, BOX, state.focused, ink(state), 0, top);
  if (state.checked) surface.fillRect(3, top + 3, BOX - 6, BOX - 6, ink(state));
  surface.drawText(state.label, BOX + 4, (surface.height - LINE) >> 1, { color: ink(state) });
}

function drawButton(surface: Surface, state: ButtonState): void {
  const { width: w, height: h } = surface;
  surface.drawText(state.label, w >> 1, (h - LINE) >> 1, { color: ink(state), align: 'center' });
  frame(surface, w, h, state.focused, ink(state));
  if (state.pressed) surface.fillRect(0, 0, w, h, INVERSE);
}

/** Puts native controls over a panel. Like the other extras, it is to be destroyed before the panel. */
export function createUI(panel: Bowled): UI {
  const { canvas } = panel,
    abort = new AbortController(),
    { signal } = abort,
    layer = document.createElement('div'),
    drawn = new Set<(time?: number) => void>(),
    listeners = new Set<() => void>();
  let request = 0,
    placed = '';

  const changed = () => {
    if (!listeners.size) return;
    request ||= requestAnimationFrame(() => {
      request = 0;
      for (const listener of listeners) listener();
    });
  };

  /** Over the canvas, wherever it is by now. */
  const place = () => {
    const { offsetLeft, offsetTop } = canvas,
      { pitch, width, height } = panel,
      now = [offsetLeft, offsetTop, pitch, width, height].join();
    if (now === placed) return;
    placed = now;
    move(layer, {
      left: `${offsetLeft}px`,
      top: `${offsetTop}px`,
      'font-size': `${pitch * EM}px`,
      width: em(width),
      height: em(height),
    });
  };

  layer.className = 'bowled-ui';
  layer.style.cssText = LAYER;
  if (getComputedStyle(canvas).position === 'fixed') layer.style.setProperty('position', 'fixed', 'important');
  canvas.after(layer);
  style(layer.getRootNode() as Document | ShadowRoot);
  place();
  const observer = new ResizeObserver(place);
  observer.observe(canvas);
  observer.observe(canvas.parentElement ?? canvas);

  // `input` and `scroll` of a field, and what moves the focus or ends a press
  for (const type of ['input', 'scroll', 'focusin', 'focusout', 'pointerdown', 'keydown', 'keyup', 'compositionend'])
    layer.addEventListener(type, changed, { signal, capture: true });
  // the release may be anywhere
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, changed, { signal });
  document.addEventListener('selectionchange', () => layer.querySelector('.bowled-text:focus') && changed(), {
    signal,
  });

  /** What all controls have in common. `read` tells what to draw it from. */
  function add<State extends ControlState>(
    element: HTMLInputElement | HTMLButtonElement,
    options: ControlOptions<State>,
    w: number,
    h: number,
    read: (common: ControlState, control: Control, time?: number) => State,
    look: (surface: Surface, state: State) => void,
  ) {
    if (signal.aborted) throw new Error('Bowled: the controls were destroyed');
    const paint = options.draw ?? look;
    let surface = new Surface(),
      at = '';

    const control: Control = {
      x: options.x,
      y: options.y,
      w: options.w ?? w,
      h: options.h ?? h,
      get label() {
        return element.ariaLabel ?? '';
      },
      set label(label) {
        element.ariaLabel = label;
      },
      get hidden() {
        return !!element.hidden;
      },
      set hidden(hidden) {
        element.hidden = hidden;
        // a page may well give a `display` to its inputs
        element.style.setProperty('display', hidden ? 'none' : 'block', 'important');
      },
      get disabled() {
        return element.disabled;
      },
      set disabled(disabled) {
        element.disabled = disabled;
      },
      focus: () => element.focus(),
      destroy() {
        drawn.delete(draw);
        element.remove();
      },
    };

    const fit = () => {
      const x = Math.round(control.x),
        y = Math.round(control.y),
        width = Math.max(1, Math.round(control.w)),
        height = Math.max(1, Math.round(control.h)),
        now = [x, y, width, height].join();
      if (now === at) return;
      at = now;
      move(element, { left: em(x), top: em(y), width: em(width), height: em(height) });
      if (surface.width !== width || surface.height !== height) surface = new Surface(width, height);
    };

    const draw = (time?: number) => {
      fit();
      if (control.hidden) return;
      const { label, disabled } = control;
      surface.clearDisplay();
      paint(surface, read({ label, disabled, focused: element.matches(':focus-visible') }, control, time));
      panel.drawSurface(surface, control.x, control.y);
    };

    element.style.cssText = NATIVE + (element.className && TEXT);
    control.label = options.label;
    control.hidden = options.hidden ?? false;
    control.disabled = options.disabled ?? false;
    fit();
    layer.append(element);
    drawn.add(draw);
    return {
      control,
      listen: (type: string, listener: () => void) => {
        element.addEventListener(type, listener);
        return () => element.removeEventListener(type, listener);
      },
    };
  }

  return {
    textField(options) {
      const element = document.createElement('input');
      element.type = 'text';
      element.className = 'bowled-text';
      // what the browser would show over the pixels
      element.autocomplete = 'off';
      element.spellcheck = false;
      element.placeholder = options.placeholder ?? '';
      if (options.maxLength !== undefined) element.maxLength = options.maxLength;
      element.value = options.value ?? '';
      prepare(element.value);

      let composed: { from: number; length: number } | null = null,
        seen = '',
        since = 0,
        told = element.value,
        fresh = false;

      const read = (common: ControlState, _: Control, time?: number): TextFieldState => {
        const { value, placeholder, selectionStart, selectionEnd, selectionDirection } = element,
          x = LEFT - Math.round(element.scrollLeft / panel.pitch),
          start = selectionStart ?? 0,
          end = selectionEnd ?? start,
          span = (from: number, to: number): Span => {
            const left = widthOf(value.slice(0, from));
            return { x: x + left, w: widthOf(value.slice(0, to)) - left };
          },
          focused = common.focused && !common.disabled,
          now = [value, start, end, focused].join();
        prepare(value);
        if (now !== seen) {
          seen = now;
          since = time ?? 0;
        }
        const on = time === undefined || (time - since) % (2 * BLINK) < BLINK;
        return {
          ...common,
          focused,
          value,
          placeholder,
          x,
          caret:
            focused && start === end && on ? span(selectionDirection === 'backward' ? start : end, end).x - 1 : null,
          selection: focused && start !== end ? span(start, end) : null,
          composing: composed && span(composed.from, composed.from + composed.length),
        };
      };
      const { control, listen } = add(element, options, options.w, LINE + 6, read, drawTextField);
      // ahead of the listeners of the app, and before the browser lays out a character it has no width for
      listen('input', () => {
        prepare(element.value);
        // Safari also tells of what `maxLength` kept out
        fresh = element.value !== told;
        told = element.value;
      });
      listen('compositionstart', () => (composed = { from: element.selectionStart ?? 0, length: 0 }));
      element.addEventListener('compositionupdate', ({ data }) => composed && (composed.length = data.length));
      listen('compositionend', () => (composed = null));

      return Object.defineProperties(control, {
        element: { value: element, enumerable: true },
        value: {
          get: () => element.value,
          set(value: string) {
            prepare(value);
            element.value = value;
            told = element.value;
          },
          enumerable: true,
        },
        on: {
          value: (_: 'input', listener: (value: string) => void) =>
            listen('input', () => fresh && listener(element.value)),
        },
      }) as TextField;
    },

    checkbox(options) {
      const element = document.createElement('input');
      element.type = 'checkbox';
      element.checked = options.checked ?? false;
      const { control, listen } = add(
        element,
        options,
        BOX + 4 + widthOf(options.label),
        LINE,
        (common): CheckboxState => ({ ...common, checked: element.checked }),
        drawCheckbox,
      );
      return Object.defineProperties(control, {
        element: { value: element, enumerable: true },
        checked: {
          get: () => element.checked,
          set(checked: boolean) {
            element.checked = checked;
          },
          enumerable: true,
        },
        on: {
          value: (_: 'input', listener: (checked: boolean) => void) => listen('input', () => listener(element.checked)),
        },
      }) as Checkbox;
    },

    button(options) {
      const element = document.createElement('button');
      // not one that sends the form the panel may be in
      element.type = 'button';
      const { control, listen } = add(
        element,
        options,
        widthOf(options.label) + 11,
        LINE + 6,
        (common): ButtonState => ({ ...common, pressed: element.matches(':active:enabled') }),
        drawButton,
      );
      return Object.defineProperties(control, {
        element: { value: element, enumerable: true },
        on: { value: (_: 'press', listener: () => void) => listen('click', () => listener()) },
      }) as Button;
    },

    draw(time) {
      if (signal.aborted) return;
      place();
      for (const draw of drawn) draw(time);
    },
    on(_, listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    destroy() {
      if (signal.aborted) return;
      abort.abort();
      observer.disconnect();
      cancelAnimationFrame(request);
      listeners.clear();
      drawn.clear();
      layer.remove();
    },
  };
}
