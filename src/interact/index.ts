/** Parts of a panel that answer to the pointer. */
import type { Bowled, PointerState } from '../bowled.ts';

export interface Drag {
  move?(pointer: PointerState, event: PointerEvent): void;
  /** Also when the browser takes the gesture away or the zone is removed: the event is then a `pointercancel`. */
  end?(pointer: PointerState, event: PointerEvent): void;
}

/** Columns and rows from the top left of the panel. */
export interface Offset {
  x: number;
  y: number;
}

/** In OLED pixels, from the origin it was added at: that of the panel by default. Its fields may change at any time, as when the page is laid out again. */
export interface Zone {
  x: number;
  y: number;
  w: number;
  h: number;
  /** The ellipse inside the rectangle. */
  round?: boolean;
  hidden?: boolean;
  /** A finger that moves on it scrolls the page, instead of dragging. */
  pans?: boolean;
  enter?(): void;
  leave?(): void;
  /** Pressed and let go on it. */
  press?(event: PointerEvent): void;
  /** Follows the pointer from where it is pressed until it lets go, wherever it is by then. */
  drag?(pointer: PointerState, event: PointerEvent): Drag;
}

export interface Zones {
  /**
   * Adds a zone, or a list that is read again each time, to change freely. Zones added later, and those
   * later in a list, are above. `origin` is where their coordinates start, as for a part of a page that
   * scrolls. Returns the function that takes them away.
   */
  add(zone: Zone | (() => readonly Zone[]), origin?: () => Offset): () => void;
  /** Under a mouse or a pen: a finger does not hover. */
  readonly hovered: Zone | null;
  /** What the last press landed on, kept after it ends: `null` if it was on no zone. */
  readonly pressed: Zone | null;
  /** Looks again at what is under the pointer: call it when zones move under a pointer that does not. */
  update(): void;
  destroy(): void;
}

const inside = ({ x, y, w, h, round, hidden }: Zone, px: number, py: number): boolean => {
  if (hidden || px < x || py < y || px >= x + w || py >= y + h) return false;
  return !round || ((px + 0.5 - x) / w - 0.5) ** 2 + ((py + 0.5 - y) / h - 0.5) ** 2 <= 0.25;
};

interface Group {
  list(): readonly Zone[];
  origin?(): Offset;
}

/**
 * The page still scrolls under a finger, except where it lands on a zone that drags. A panel that also has
 * `on` listeners of the pointer does not scroll at all.
 */
export function createZones(panel: Bowled): Zones {
  const groups: Group[] = [],
    abort = new AbortController(),
    { canvas, pointer } = panel,
    before = canvas.style.cursor;
  let hovered: Zone | null = null,
    pressed: Zone | null = null,
    held: { id: number; zone: Zone; drag?: Drag } | null = null,
    mouse = true;

  const at = (px: number, py: number): Zone | null => {
    for (let i = groups.length - 1; i >= 0; i--) {
      const { list, origin } = groups[i],
        { x, y } = origin?.() ?? { x: 0, y: 0 },
        hit = list().findLast((zone) => inside(zone, px - x, py - y));
      if (hit) return hit;
    }
    return null;
  };

  const cursor = () => {
    const over = held?.zone ?? hovered,
      style = held?.drag ? 'grabbing' : over?.drag ? 'grab' : over?.press ? 'pointer' : before;
    if (canvas.style.cursor !== style) canvas.style.cursor = style;
  };

  const hover = (zone: Zone | null) => {
    if (zone !== hovered) {
      const previous = hovered;
      hovered = null;
      previous?.leave?.();
      // Leaving can destroy all zones, including the one we were about to enter.
      if (abort.signal.aborted) return;
      hovered = zone;
      zone?.enter?.();
    }
    cursor();
  };

  const update = () => {
    if (!held) hover(mouse && pointer.inside ? at(pointer.x, pointer.y) : null);
  };

  const release = (e: PointerEvent) => {
    if (held?.id !== e.pointerId) return;
    const { zone, drag } = held;
    held = null;
    drag?.end?.({ ...pointer }, e);
    // a gesture the browser took away, or whose end was lost, must not count as a press
    if (e.type === 'pointerup' && at(pointer.x, pointer.y) === zone) zone.press?.(e);
    update();
  };

  /** Ends the gesture of a zone that is going away. */
  const drop = () => {
    if (!held) return;
    const { id, drag } = held;
    held = null;
    drag?.end?.({ ...pointer }, new PointerEvent('pointercancel', { pointerId: id }));
  };

  const listen = <E extends keyof HTMLElementEventMap>(
    type: E,
    handle: (e: HTMLElementEventMap[E]) => void,
    passive?: boolean,
  ) => canvas.addEventListener(type, handle, { signal: abort.signal, passive });
  // not `panel.on`, which gives up scrolling with a finger; the panel's own listeners come first, so
  // `pointer` is up to date in these
  listen('pointerdown', (e) => {
    if (e.button !== 0 || held) return;
    mouse = e.pointerType !== 'touch';
    const zone = (pressed = at(pointer.x, pointer.y));
    if (!zone) return;
    held = { id: e.pointerId, zone, drag: zone.drag?.({ ...pointer }, e) };
    cursor();
  });
  listen('pointermove', (e) => {
    mouse = e.pointerType !== 'touch';
    // a context menu can swallow the end of a press
    if (!(e.buttons & 1)) release(e);
    if (!held) update();
    else if (held.id === e.pointerId) held.drag?.move?.({ ...pointer }, e);
  });
  listen('pointerup', release);
  listen('pointercancel', release);
  listen('pointerleave', () => !held && hover(null));
  listen(
    'touchstart',
    (e) => {
      const { clientX, clientY } = e.changedTouches[0],
        r = canvas.getBoundingClientRect(),
        zone = at(
          Math.floor(((clientX - r.left) / r.width) * panel.width),
          Math.floor(((clientY - r.top) / r.height) * panel.height),
        );
      if (zone?.drag && !zone.pans && e.cancelable) e.preventDefault();
    },
    false,
  );

  return {
    add(zone, origin) {
      const group: Group = { list: typeof zone === 'function' ? zone : () => [zone], origin };
      groups.push(group);
      return () => {
        const i = groups.indexOf(group);
        if (i < 0) return;
        const gone = group.list();
        groups.splice(i, 1);
        if (held && gone.includes(held.zone)) drop();
        if (pressed && gone.includes(pressed)) pressed = null;
        if (hovered && gone.includes(hovered)) hover(null);
      };
    },
    get hovered() {
      return hovered;
    },
    get pressed() {
      return pressed;
    },
    update,
    destroy() {
      if (abort.signal.aborted) return;
      abort.abort();
      groups.length = 0;
      drop();
      hover(null);
      pressed = null;
      canvas.style.cursor = before;
    },
  };
}
