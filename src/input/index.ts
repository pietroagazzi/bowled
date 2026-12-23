/** Keys and several fingers at once: state to read in `loop()`, and `on` for the moment it changes. */
import type { Bowled } from '../bowled.ts';

export interface Source<Events> {
  /** Returns the function that stops listening. */
  on<E extends keyof Events>(type: E, listener: (event: Events[E]) => void): () => void;
  destroy(): void;
}

export interface KeysOptions {
  /**
   * Codes whose default action, such as scrolling the page, is prevented while the panel has the focus.
   * The arrows and the space bar by default. Keys pressed with Ctrl, Alt or Meta are left to the browser.
   */
  capture?: readonly string[];
}

export interface Keys extends Source<{ down: string; up: string }> {
  /** `KeyboardEvent.code` of the keys held down: where the key is, whatever the layout prints on it. */
  readonly down: ReadonlySet<string>;
}

export interface TouchPoint {
  /** The `pointerId`, the same from `down` to `up`. */
  readonly id: number;
  x: number;
  y: number;
  inside: boolean;
}

export interface Touches extends Source<{ down: TouchPoint; move: TouchPoint; up: TouchPoint }> {
  /** Fingers, pens and mouse buttons held on the panel, the oldest first. Each is updated as it moves. */
  readonly all: readonly TouchPoint[];
}

export interface TouchesOptions {
  /** A finger that moves scrolls the page, and is then `up`: for a panel on a page that scrolls. */
  pans?: boolean;
}

function emitter<Events>() {
  const sets = new Map<keyof Events, Set<(event: never) => void>>();
  return {
    on<E extends keyof Events>(type: E, listener: (event: Events[E]) => void): () => void {
      let set = sets.get(type);
      if (!set) sets.set(type, (set = new Set()));
      set.add(listener);
      return () => void set.delete(listener);
    },
    emit<E extends keyof Events>(type: E, event: Events[E]): void {
      for (const listener of (sets.get(type) ?? []) as Iterable<(event: Events[E]) => void>) listener(event);
    },
    clear: () => sets.forEach((set) => set.clear()),
  };
}

/**
 * Listens to the keys on the panel alone, never on the page: the panel has to have the focus, which a click
 * on it gives, as does Tab. A panel without a `tabindex` is given one.
 */
export function createKeys(
  panel: Bowled,
  { capture = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'] }: KeysOptions = {},
): Keys {
  const { canvas } = panel,
    { on, emit, clear } = emitter<{ down: string; up: string }>(),
    abort = new AbortController(),
    { signal } = abort,
    down = new Set<string>(),
    added = !canvas.hasAttribute('tabindex');
  if (added) canvas.tabIndex = 0;

  const release = (code: string) => {
    if (down.delete(code)) emit('up', code);
  };
  const releaseAll = () => {
    for (const code of down) release(code);
  };

  canvas.addEventListener(
    'keydown',
    (e) => {
      const code = e.code || e.key;
      if (capture.includes(code) && !(e.ctrlKey || e.altKey || e.metaKey)) e.preventDefault();
      if (!down.has(code)) {
        down.add(code);
        emit('down', code);
      }
    },
    { signal },
  );
  canvas.addEventListener(
    'keyup',
    (e) => {
      // macOS sends no keyup for what is let go while Meta is held
      if (e.key === 'Meta') releaseAll();
      else release(e.code || e.key);
    },
    { signal },
  );
  // the keyup goes to whatever has the focus by then
  canvas.addEventListener('blur', releaseAll, { signal });

  return {
    down,
    on,
    destroy() {
      if (signal.aborted) return;
      abort.abort();
      clear();
      down.clear();
      if (added) canvas.removeAttribute('tabindex');
    },
  };
}

/** Follows every pointer on its own, where `panel.pointer` has one. The page no longer scrolls under a finger, unless it `pans`. */
export function createTouches(panel: Bowled, { pans = false }: TouchesOptions = {}): Touches {
  const { canvas } = panel,
    { on, emit, clear } = emitter<{ down: TouchPoint; move: TouchPoint; up: TouchPoint }>(),
    abort = new AbortController(),
    { signal } = abort,
    held = new Map<number, TouchPoint>(),
    // the panel already knows when to give up scrolling, and when to take it back
    off = pans ? undefined : panel.on('down', () => {});

  const place = (touch: TouchPoint, e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    touch.x = Math.floor(((e.clientX - r.left) / r.width) * panel.width);
    touch.y = Math.floor(((e.clientY - r.top) / r.height) * panel.height);
    touch.inside = touch.x >= 0 && touch.y >= 0 && touch.x < panel.width && touch.y < panel.height;
  };
  const release = (e: PointerEvent) => {
    const touch = held.get(e.pointerId);
    if (!touch) return;
    held.delete(e.pointerId);
    place(touch, e);
    emit('up', { ...touch });
  };
  const listen = (type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', fn: typeof release) =>
    canvas.addEventListener(type, fn, { signal });

  listen('pointerdown', (e) => {
    if (e.button !== 0) return;
    const touch = { id: e.pointerId, x: 0, y: 0, inside: true };
    place(touch, e);
    held.set(e.pointerId, touch);
    emit('down', { ...touch });
  });
  listen('pointermove', (e) => {
    // a context menu can swallow the end of a press
    if (!(e.buttons & 1)) return release(e);
    const touch = held.get(e.pointerId);
    if (!touch) return;
    place(touch, e);
    emit('move', { ...touch });
  });
  listen('pointerup', release);
  listen('pointercancel', release);

  return {
    get all() {
      return [...held.values()];
    },
    on,
    destroy() {
      if (signal.aborted) return;
      abort.abort();
      clear();
      held.clear();
      off?.();
    },
  };
}
