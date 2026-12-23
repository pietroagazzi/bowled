/** A page that scrolls behind one panel: scenes stacked from the top, only the visible ones drawn. */
import type { Bowled } from '../bowled.ts';
import type { Zone, Zones } from '../interact/index.ts';

/** A stretch of the page. Coordinates start at its top left corner. */
export abstract class Scene {
  /** Its first row in the page, and how many it has. Set when the page is laid out. */
  top = 0;
  height = 0;
  /** What answers to the pointer, from the back to the front. Read again each time, to change freely. */
  targets: readonly Zone[] = [];
  /** Arranges the scene for a viewport of `w` × `h` OLED pixels and returns the height it takes. */
  abstract layout(w: number, h: number): number;
  /**
   * `time` is in milliseconds, `dt` the seconds since the last frame. `scroll` is how many rows of the
   * scene are above the top of the screen, negative before it gets there.
   */
  abstract draw(time: number, dt: number, scroll: number): void;
}

/** Row of a scene taller than the screen at which a part as tall as `h` stays still while it scrolls. */
export const pinned = (scroll: number, height: number, h: number): number =>
  Math.round(Math.max(0, Math.min(height - h, scroll)));

export interface StartOptions {
  /** More places that have a name in the address, besides the scenes: each gives its row in the page. */
  anchors?: Record<string, () => number>;
  /** Called every time the scenes have been arranged. */
  arranged?(): void;
}

export interface Scroll {
  /** Row of the page at the top of the screen. */
  readonly row: number;
  /** Stacks the scenes, by the name they have in the address, and goes to the one in it. They replace those before. */
  start(scenes: Record<string, Scene>, options?: StartOptions): void;
  /** Arranges the scenes again. It is done by itself when the panel changes size. */
  layout(): void;
  /** Scrolls to a scene or an anchor and puts its name in the address. */
  go(name: string): void;
  /** Draws the scenes on screen, each from its own origin and clipped to its height. Call it on every frame. */
  draw(time: number, delta: number): void;
  destroy(): void;
}

/**
 * The panel must fill the window, as one made on the body does. The page gets the height of the scenes,
 * which is what makes it scroll. With `zones`, the targets of the scenes answer where they are on screen.
 */
export function createScroll(panel: Bowled, { zones }: { zones?: Zones } = {}): Scroll {
  const before = document.body.style.height,
    off: (() => void)[] = [];
  let scenes: Scene[] = [],
    anchors = new Map<string, () => number>(),
    arranged: (() => void) | undefined;

  const row = () => Math.round(scrollY / panel.pitch);

  const layout = () => {
    // the panel is as tall as the largest viewport; scenes must fit the smallest, with the browser's bars out
    const h = Math.floor(document.documentElement.clientHeight / panel.pitch);
    let top = 0;
    for (const scene of scenes) {
      scene.top = top;
      scene.height = scene.layout(panel.width, h);
      top += scene.height;
    }
    document.body.style.height = `${top * panel.pitch}px`;
    arranged?.();
  };

  const visit = (name: string) => {
    const place = anchors.get(name);
    if (place) scrollTo(0, place() * panel.pitch);
  };

  /** The name in the address, which the browser may have escaped. */
  const named = () => {
    const raw = location.hash.slice(1);
    if (anchors.has(raw)) return raw;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  };

  /** Goes to the name in the address, and marks the entry of the history as seen. */
  const arrive = () => {
    visit(named());
    if (history.state === null) history.replaceState({}, '');
  };

  // going back to an entry already seen, the browser restores where the page was
  const follow = () => {
    if (history.state === null) arrive();
  };

  const clear = () => {
    off.splice(0).forEach((stop) => stop());
    anchors.clear();
  };

  return {
    get row() {
      return row();
    },
    start(list, options = {}) {
      clear();
      scenes = Object.values(list);
      arranged = options.arranged;
      for (const [name, scene] of Object.entries(list)) anchors.set(name, () => scene.top);
      for (const [name, place] of Object.entries(options.anchors ?? {})) anchors.set(name, place);
      layout();
      off.push(panel.on('resize', layout));
      addEventListener('hashchange', follow);
      off.push(() => removeEventListener('hashchange', follow));
      if (zones)
        for (const scene of scenes)
          off.push(
            zones.add(
              () => scene.targets,
              () => ({ x: 0, y: scene.top - row() }),
            ),
          );
      // the page had no height until now
      arrive();
    },
    layout,
    go(name) {
      history.pushState({}, '', `#${name}`);
      visit(name);
    },
    draw(time, delta) {
      // scrolling moves the page under a still pointer
      zones?.update();
      const scroll = row(),
        dt = Math.min(delta, 50) / 1000;
      try {
        for (const scene of scenes) {
          const { top, height } = scene;
          if (top + height <= scroll || top >= scroll + panel.height) continue;
          panel.setOrigin(0, top - scroll).setClip(0, 0, panel.width, height);
          scene.draw(time, dt, scroll - top);
        }
      } finally {
        panel.setOrigin(0, 0).clearClip();
      }
    },
    destroy() {
      clear();
      scenes = [];
      document.body.style.height = before;
    },
  };
}
