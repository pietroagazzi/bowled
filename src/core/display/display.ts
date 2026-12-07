import { onAssetChange } from '../../plugin/registry.ts';
import { use } from '../../registry/install.ts';
import { loadFonts } from '../../font/ttf.ts';
import { parseInk } from '../paint/ink.ts';
import type { Effect, Transition } from '../../plugin/transition.ts';
import type { TransitionName } from '../../registry/transitions.ts';
import type { EffectName } from '../../registry/effects.ts';
import { createRenderer, type Look, type Renderer } from '../renderer.ts';
import { originCell } from '../paint/anchor.ts';
import { PRESSABLE, Scene, type Painter } from '../scene/scene.ts';
import { injectStyles } from '../styles.ts';
import { lightBuffer, Surface } from '../paint/surface.ts';
import { clearRasters } from '../paint/text.ts';
import type { AnimateOptions, BowledOptions, BowledRuntimeOptions } from './options.ts';

const PITCH_PROPERTY = '--bowled-px';

const LAYOUT_EVENTS = (
  'pointerover pointerout pointerdown pointerup pointercancel focusin focusout input change select keydown keyup ' +
  'reset toggle load error loadeddata play pause seeked close invalid'
).split(' ');

/**
 * A page (or a panel) made of OLED pixels.
 *
 * Frame = [rebuild the display list from the DOM] → [paint it on the framebuffer] →
 * [pixel response] → [upload changed rows and draw]. Each stage only runs when needed;
 * with nothing moving there is no rAF loop at all.
 */
export class BowledDisplay {
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly surface = new Surface();
  readonly ready: Promise<void>;
  readonly rendererKind: 'webgl' | '2d';
  /** Effective pitch in CSS px. */
  pitch = 1;
  /** Frame cost of the last update, in ms. */
  readonly stats = { build: 0, paint: 0, present: 0, frames: 0, items: 0 };

  private o: Required<BowledOptions>;
  private scene: Scene;
  private renderer: Renderer;
  private page: boolean;
  private pitchStyle: CSSStyleDeclaration;
  private pitchOverride?: { value: string; priority: string; applied: string };
  private addedRootClass = false;
  /** Unmoved copy of the pinned boxes, above the canvas that follows the scroll. Page displays only. */
  private pinned: HTMLCanvasElement | null = null;
  private shift = [0, 0];
  private tallest = { width: 0, height: 0 };
  private touch = matchMedia('(pointer: coarse)');
  private shown = new Uint8Array(0);
  /** 32-bit views of `shown` and the surface, rebuilt only when either buffer is reallocated. */
  private words: [Uint32Array, Uint32Array] | null = null;
  private look: Look = { dot: 0.9, shape: 'square', glow: 0, off: 0, lamp: [0, 0, 1, 1] };
  private lamp = { x: NaN, y: NaN, tx: NaN, ty: NaN, on: 0 };
  private needsLayout = true;
  private needsPaint = true;
  private needsDraw = true;
  private scrolled = false;
  private animating = false;
  private raf = 0;
  private timer = 0;
  private timerAt = 0;
  private lastTime = 0;
  /** Pitch in device pixels. */
  private device = 2;
  private abort = new AbortController();
  private mutations: MutationObserver;
  private resizes: ResizeObserver;
  private motion = matchMedia('(prefers-reduced-motion: reduce)');

  constructor(options?: BowledOptions);
  constructor(root: HTMLElement | string, options?: BowledOptions);
  constructor(rootOrOptions: HTMLElement | string | BowledOptions = document.body, options: BowledOptions = {}) {
    const isRoot = typeof rootOrOptions === 'string' || rootOrOptions instanceof HTMLElement;
    const rawRoot = isRoot ? resolveHtmlElement(rootOrOptions) : document.body;
    const opts = isRoot ? options : rootOrOptions;
    this.root = rawRoot === document.documentElement ? document.body : rawRoot;
    this.page = this.root === document.body;
    this.pitchStyle = (this.page ? document.documentElement : this.root).style;
    this.o = {
      pitch: 1,
      dot: 0.9,
      shape: 'square',
      glow: 0,
      persistence: 35,
      boot: 'iris',
      bootDuration: 1100,
      tones: 16,
      light: false,
      ripple: true,
      renderer: 'auto',
      styles: true,
      plugins: [],
      ...opts,
    };
    this.scene = new Scene(() => this.sync());
    this.scene.reduced = this.surface.still = this.motion.matches;

    this.mutations = new MutationObserver((records) => {
      if (records.some((r) => r.target !== this.canvas && r.target !== this.pinned)) this.sync(true);
    });
    this.resizes = new ResizeObserver(() => this.resize());

    const made = createRenderer(overlay, this.o.renderer);
    this.renderer = made.renderer;
    this.canvas = made.canvas;
    this.rendererKind = made.renderer.kind;
    try {
      // The boot effect may come from a plugin.
      opts.plugins?.forEach(use);
      if (this.o.styles) injectStyles();
      this.addedRootClass = !this.root.classList.contains('bowled-on');
      this.root.classList.add('bowled-on');
      this.root.prepend(this.canvas);
      // Start loading before measuring so the layout gets the right font metrics.
      this.ready = loadFonts(true)
        .catch(() => undefined)
        .then(() => {
          if (this.abort.signal.aborted) return;
          this.scene.ready = true;
          this.sync(true);
        });
      this.mutations.observe(this.root, { subtree: true, childList: true, attributes: true, characterData: true });
      this.resizes.observe(this.root);
      this.listen();
      this.resize();

      if (this.o.boot && !this.surface.still) this.boot(this.o.boot, this.o.bootDuration);
    } catch (error) {
      this.destroy();
      throw error;
    }
  }

  /** Re-reads the DOM on the next frame. `layout` also drops cached text positions. */
  sync(layout = false): void {
    if (layout) this.scene.epoch++;
    this.needsLayout = true;
    this.schedule();
  }

  /** Changes display options at runtime. */
  configure(options: BowledRuntimeOptions): void {
    if (this.abort.signal.aborted) return;
    for (const key of ['renderer', 'styles', 'boot', 'bootDuration']) {
      if (Object.hasOwn(options, key)) throw new TypeError(`Bowled: "${key}" can only be set when creating a display`);
    }
    options.plugins?.forEach(use);
    Object.assign(this.o, options);
    this.resize();
  }

  /** Switches the whole panel on with an effect. */
  boot(effect: EffectName | TransitionName | Effect | Transition = 'iris', duration = 1100): Promise<void> {
    return this.animate(this.root, effect, { duration });
  }

  /** Brings an element in (or out, with `reverse`) with an effect or a transition. */
  animate(
    el: Element | string,
    effect: EffectName | TransitionName | Effect | Transition = 'dissolve',
    { duration, delay = 0, reverse = false, from }: AnimateOptions = {},
  ): Promise<void> {
    if (this.abort.signal.aborted) return Promise.resolve();
    return this.scene.play(resolveElement(el, this.root), effect, performance.now() + delay, duration, reverse, from);
  }

  /**
   * Sends a ripple through the pixels around a viewport point. With `within` it belongs to
   * that element: it moves with it, stays inside it and hides under whatever covers it.
   */
  ripple(clientX: number, clientY: number, within: Element = this.root): void {
    if (this.surface.still) return;
    const r = within.getBoundingClientRect();
    this.scene.ripple(within, clientX - r.left, clientY - r.top, performance.now());
    this.sync();
  }

  /** Moves the lamp (see the `light` option) to a viewport point. */
  moveLight(clientX: number, clientY: number): void {
    const o = this.canvas.getBoundingClientRect();
    this.lamp.tx = (clientX - o.left) / this.pitch;
    this.lamp.ty = (clientY - o.top) / this.pitch;
    if (this.o.light) this.schedule();
  }

  /** Registers a painter for elements matching a selector. Returns an unregister function. */
  painter(selector: string, painter: Painter): () => void {
    const entry: [string, Painter] = [selector, painter];
    this.scene.painters.push(entry);
    this.sync();
    return () => {
      this.scene.painters = this.scene.painters.filter((e) => e !== entry);
      this.sync();
    };
  }

  /** Repaints without touching the DOM (cheap: use it from custom drawings). */
  repaint(): void {
    this.needsPaint = true;
    this.schedule();
  }

  destroy(): void {
    if (this.abort.signal.aborted) return;
    this.abort.abort();
    this.mutations.disconnect();
    this.resizes.disconnect();
    cancelAnimationFrame(this.raf);
    clearTimeout(this.timer);
    this.renderer.dispose();
    this.canvas.remove();
    this.pinned?.remove();
    if (this.addedRootClass) this.root.classList.remove('bowled-on');
    const { pitchStyle: style, pitchOverride: override } = this;
    if (
      override &&
      style.getPropertyValue(PITCH_PROPERTY) === override.applied &&
      !style.getPropertyPriority(PITCH_PROPERTY)
    ) {
      if (override.value) style.setProperty(PITCH_PROPERTY, override.value, override.priority);
      else style.removeProperty(PITCH_PROPERTY);
    }
    for (const run of this.scene.runs.values()) run.done?.();
    this.scene.runs.clear();
  }

  [Symbol.dispose](): void {
    this.destroy();
  }

  private listen(): void {
    const { signal } = this.abort;
    signal.addEventListener(
      'abort',
      onAssetChange(() => this.sync()),
    );
    const passive = { capture: true, passive: true, signal };
    for (const type of LAYOUT_EVENTS) this.root.addEventListener(type, () => this.sync(), passive);
    addEventListener(
      'scroll',
      (e) => {
        if (!this.page && e.target === document) return;
        this.scrolled = true;
        this.sync();
      },
      passive,
    );
    addEventListener('resize', () => this.resize(), passive);
    document.addEventListener('selectionchange', () => this.sync(), passive);
    document.addEventListener('visibilitychange', () => this.sync(), passive);
    document.fonts?.addEventListener(
      'loadingdone',
      () => {
        clearRasters();
        this.sync(true);
      },
      { signal },
    );
    for (const type of ['transitionrun', 'animationstart'])
      this.root.addEventListener(
        type,
        () => {
          this.animating = true;
          this.sync();
        },
        passive,
      );
    this.motion.addEventListener(
      'change',
      () => {
        this.scene.reduced = this.surface.still = this.motion.matches;
        this.sync();
      },
      { signal },
    );
    const { pointer } = this.scene;
    addEventListener(
      'pointermove',
      (e) => {
        pointer.move(e);
        if (this.o.light) this.moveLight(e.clientX, e.clientY);
        // anything else that cares for the pointer is already asking for frames
        if (this.scene.spotted) this.repaint();
        if (
          e.buttons &&
          (document.activeElement?.nodeName === 'INPUT' || document.activeElement?.nodeName === 'TEXTAREA')
        )
          this.sync();
      },
      passive,
    );
    addEventListener(
      'pointerdown',
      (e) => pointer.press(e, performance.now(), this.scene.origin, this.pitch, this.scene.ox, this.scene.oy),
      passive,
    );
    for (const type of ['pointerup', 'pointercancel'] as const)
      addEventListener(
        type,
        (e) => {
          pointer.release(e);
          if (e.pointerType !== 'mouse') this.spot(null);
        },
        passive,
      );
    document.documentElement.addEventListener(
      'pointerleave',
      () => {
        pointer.leave();
        this.spot(null);
      },
      { signal },
    );
    this.root.addEventListener(
      'pointerover',
      (e) => {
        const t = e.pointerType === 'touch' ? null : (e.target as Element).closest?.(PRESSABLE);
        this.spot(t && !t.matches(':disabled') ? t : null);
      },
      passive,
    );
    this.root.addEventListener('bowled:paint', () => this.repaint(), { signal });
    // an element changed how it stacks: the list is stale, the text positions are not
    this.root.addEventListener('bowled:layout', () => this.sync(), { signal });
    this.root.addEventListener(
      'focusin',
      (e) => {
        const r =
          (e.target as Element).matches(':focus-visible') &&
          this.o.light &&
          (e.target as Element).getBoundingClientRect();
        if (r) this.moveLight(r.left + r.width / 2, r.top + r.height / 2);
      },
      passive,
    );
    this.root.addEventListener(
      'pointerdown',
      (e) => {
        const t = this.o.ripple && (e.target as Element).closest?.(PRESSABLE);
        if (t && t.getAttribute('data-bowled-ripple') !== 'off') this.ripple(e.clientX, e.clientY, t);
      },
      passive,
    );
  }

  private spot(el: Element | null): void {
    if (!this.surface.still && this.scene.spot(el, performance.now())) this.sync();
  }

  private setPitch(): void {
    const dpr = devicePixelRatio || 1;
    this.device = Math.max(2, Math.round(this.o.pitch * dpr));
    const px = `${(this.pitch = this.device / dpr)}px`;
    const style = this.pitchStyle;
    const value = style.getPropertyValue(PITCH_PROPERTY);
    if (value === px) return;
    const priority = style.getPropertyPriority(PITCH_PROPERTY);
    if (!this.pitchOverride || value !== this.pitchOverride.applied || priority) {
      this.pitchOverride = { value, priority, applied: px };
    } else {
      this.pitchOverride.applied = px;
    }
    style.setProperty(PITCH_PROPERTY, px);
  }

  private measure(): { cols: number; rows: number; left: number; top: number } {
    const pitch = this.pitch;
    let w: number,
      h: number,
      left = 0,
      top = 0;
    if (this.page) {
      w = document.documentElement.clientWidth;
      h = innerHeight;
      // mobile toolbars slide while scrolling: keeping the tallest size avoids reallocating mid-gesture
      if (this.touch.matches && w === this.tallest.width) h = Math.max(h, this.tallest.height);
      this.tallest = { width: w, height: h };
    } else {
      // keep nested panels on the same document-wide lattice
      const r = this.root.getBoundingClientRect();
      left = -((((r.left + scrollX + this.root.clientLeft) % pitch) + pitch) % pitch);
      top = -((((r.top + scrollY + this.root.clientTop) % pitch) + pitch) % pitch);
      w = this.root.clientWidth - left;
      h = this.root.clientHeight - top;
    }
    // one spare row and column cover what the sub-cell scroll offset uncovers
    const spare = this.page ? 1 : 0;
    return {
      cols: Math.max(1, Math.ceil(w / pitch)) + spare,
      rows: Math.max(1, Math.ceil(h / pitch)) + spare,
      left,
      top,
    };
  }

  private resize(): void {
    this.surface.tones = this.o.tones;
    this.setPitch();
    const { cols, rows, left, top } = this.measure(),
      { pitch, device, canvas: c } = this;
    if (cols !== this.surface.w || rows !== this.surface.h || c.width !== cols * device) {
      this.surface.resize(cols, rows);
      this.shown = lightBuffer(cols * rows);
      this.renderer.resize(cols, rows, device);
      c.style.width = `${cols * pitch}px`;
      c.style.height = `${rows * pitch}px`;
      if (this.pinned) this.match(this.pinned);
      this.scrolled = true; // content moves: no ghosting
    }
    if (!this.page) {
      c.style.left = `${left}px`;
      c.style.top = `${top}px`;
    }
    this.needsDraw = true;
    this.sync(true);
  }

  private schedule(): void {
    if (!this.abort.signal.aborted && !this.raf) this.raf = requestAnimationFrame(this.frame);
  }

  private later(ms: number): void {
    if (ms <= 17) return this.schedule();
    const at = performance.now() + ms;
    if (this.timer && this.timerAt <= at) return;
    clearTimeout(this.timer);
    this.timerAt = at;
    this.timer = window.setTimeout(() => {
      this.timer = 0;
      this.repaint();
    }, ms - 8);
  }

  private frame = (): void => {
    this.raf = 0;
    // performance.now(), not the rAF timestamp: effects are started from event handlers
    const now = performance.now();
    const dt = Math.min(100, now - this.lastTime);
    this.lastTime = now;
    const s = this.surface,
      st = this.stats;
    let t0 = now;

    if (this.needsLayout) {
      this.needsLayout = false;
      this.needsPaint = true;
      const cs = getComputedStyle(this.root);
      this.scene.ink = parseInk(cs.color);
      this.scene.bright = parseInk(cs.getPropertyValue('--bowled-bright'), this.scene.ink);
      const { dot, shape, glow } = this.o,
        off = (parseInk(cs.getPropertyValue('--bowled-off') || '#0e0e0e') & 255) / 255,
        l = this.look;
      if (dot !== l.dot || shape !== l.shape || glow !== l.glow || off !== l.off) {
        Object.assign(l, { dot, shape, glow, off });
        this.needsDraw = true;
      }
      if (this.page) this.follow();
      this.scene.build(this.root, this.canvas, s.w, s.h, this.pitch, this.page, now);
      // the copy needs a fresh drawing buffer even when no light changed
      if (this.scene.pins.length) this.needsDraw = true;
      if (this.animating) {
        this.animating = this.root.getAnimations({ subtree: true }).some((a) => a.playState === 'running');
        if (this.animating) this.sync();
      }
      st.items = this.scene.items.length;
      const t = performance.now();
      st.build = t - t0;
      t0 = t;
    }

    if (this.needsPaint) {
      this.needsPaint = false;
      this.scene.pointer.step(dt, this.scene.origin, this.pitch);
      s.clear();
      for (const item of this.scene.items) {
        s.clip = item.clip;
        s.alpha = item.alpha;
        item.paint(s, now);
      }
      s.reset();
      if (s.tones < 256) s.dither(originCell(scrollX, this.pitch), originCell(scrollY, this.pitch));
      if (s.next <= 17) this.needsPaint = true;
      if (s.next < Infinity) this.later(s.next);
      const t = performance.now();
      st.paint = t - t0;
      t0 = t;
    }

    this.moveLamp(dt);
    this.present(dt);
    st.present = performance.now() - t0;
    st.frames++;
  };

  /** Moves the canvas by the part of the scroll offset that is smaller than a cell, in whole device pixels. */
  private follow(): void {
    const dpr = devicePixelRatio || 1,
      p = this.pitch;
    const x = Math.round((scrollX - originCell(scrollX, p) * p) * dpr) / dpr;
    const y = Math.round((scrollY - originCell(scrollY, p) * p) * dpr) / dpr;
    if (x === this.shift[0] && y === this.shift[1]) return;
    this.shift[0] = x;
    this.shift[1] = y;
    this.canvas.style.transform = x || y ? `translate(${-x}px,${-y}px)` : '';
  }

  /** Must run in the same task as the draw: the WebGL buffer is discarded after compositing. */
  private copyPins(): void {
    if (!this.page) return;
    const pins = this.shift[0] || this.shift[1] ? this.scene.pins : [];
    if (!pins.length) {
      if (this.pinned && !this.pinned.hidden) this.pinned.hidden = true;
      return;
    }
    if (!this.pinned) {
      this.match((this.pinned = overlay()));
      this.canvas.after(this.pinned);
      this.mutations.takeRecords();
    }
    const c = this.pinned;
    if (c.hidden) c.hidden = false;
    const ctx = c.getContext('2d')!,
      d = this.device;
    ctx.clearRect(0, 0, c.width, c.height);
    // both renderers are opaque, so the copy fully covers the moved canvas below. That canvas still
    // shows the box too, moved up and left by less than a cell: its edge would peek out as a second
    // border, so the sliver is blacked out (what lay under the box there is not on the canvas)
    const sx = Math.ceil((this.shift[0] * d) / this.pitch),
      sy = Math.ceil((this.shift[1] * d) / this.pitch);
    ctx.fillStyle = '#000';
    for (const { x0, y0, x1, y1 } of pins) {
      const x = x0 * d,
        y = y0 * d,
        w = (x1 - x0) * d,
        h = (y1 - y0) * d;
      ctx.drawImage(this.canvas, x, y, w, h, x, y, w, h);
      if (sy) ctx.fillRect(x - sx, y - sy, w + sx, sy);
      if (sx) ctx.fillRect(x - sx, y, sx, h);
    }
  }

  /** Gives the pinned copy the size of the display canvas. */
  private match(c: HTMLCanvasElement): void {
    Object.assign(c, { width: this.canvas.width, height: this.canvas.height });
    Object.assign(c.style, { width: this.canvas.style.width, height: this.canvas.style.height });
  }

  /** Eases the lamp towards its target. Only uniforms change: nothing is repainted or uploaded. */
  private moveLamp(dt: number): void {
    const { o, lamp: m, look, surface: s } = this;
    const opt = typeof o.light === 'object' ? o.light : {},
      want = o.light && !s.still ? 1 : 0;
    if (!want && !m.on) return;
    if (isNaN(m.tx)) [m.tx, m.ty] = [s.w / 2, s.h / 3];
    if (isNaN(m.x)) [m.x, m.y] = [m.tx, m.ty];
    const k = 1 - Math.exp(-dt / 70);
    m.x += (m.tx - m.x) * k;
    m.y += (m.ty - m.y) * k;
    m.on += (want - m.on) * k;
    const moving = Math.abs(m.tx - m.x) + Math.abs(m.ty - m.y) > 0.1 || Math.abs(want - m.on) > 0.01;
    if (!moving) [m.x, m.y, m.on] = [m.tx, m.ty, want];
    const r = opt.radius ?? 180,
      amb = 1 - (1 - (opt.ambient ?? 0.6)) * m.on,
      l = look.lamp;
    if (m.x !== l[0] || m.y !== l[1] || r !== l[2] || amb !== l[3]) {
      look.lamp = [m.x, m.y, r, amb];
      this.needsDraw = true;
    }
    if (moving) this.schedule();
  }

  /** Pixel response: every dot eases towards its target; only touched rows are uploaded. */
  private present(dt: number): void {
    const target = this.surface.buf,
      shown = this.shown,
      w = this.surface.w;
    const tau = this.surface.still || this.scrolled ? 0 : this.o.persistence;
    this.scrolled = false;
    const down = tau ? Math.round(256 * (1 - Math.exp(-dt / tau))) : 256;
    const up = tau ? Math.round(256 * (1 - Math.exp(-dt / (tau * 0.35)))) : 256;
    // most dots do not change: compare four at a time
    if (this.words?.[0].buffer !== shown.buffer || this.words[1].buffer !== target.buffer)
      this.words = [new Uint32Array(shown.buffer), new Uint32Array(target.buffer)];
    const [A, B] = this.words,
      n = A.length;
    let first = -1,
      last = -1,
      moving = false;
    if (down >= 256) {
      for (let k = 0; k < n; k++) {
        if (A[k] === B[k]) continue;
        if (first < 0) first = k;
        last = k;
        A[k] = B[k];
      }
      if (first >= 0) {
        first <<= 2;
        last = (last << 2) + 3;
      }
    } else {
      for (let k = 0; k < n; k++) {
        if (A[k] === B[k]) continue;
        if (first < 0) first = k * 4;
        last = k * 4 + 3;
        for (let i = k * 4; i <= last; i++) {
          const s = shown[i],
            d = target[i] - s;
          if (d > 0) shown[i] = s + ((d * up + 255) >> 8);
          else if (d < 0) shown[i] = s - ((-d * down + 255) >> 8);
        }
        if (A[k] !== B[k]) moving = true;
      }
    }
    if (first >= 0 || this.needsDraw) {
      const h = this.surface.h;
      this.renderer.draw(
        shown,
        first >= 0 ? Math.floor(first / w) : 0,
        first >= 0 ? Math.min(h, Math.floor(last / w) + 1) : 0,
        this.look,
      );
      this.needsDraw = false;
      this.copyPins();
    }
    if (moving) this.schedule();
  }
}

/** Turns an element (default: the page) into a Bowled OLED display. */
export function createBowled(options?: BowledOptions): BowledDisplay;
export function createBowled(root: HTMLElement | string, options?: BowledOptions): BowledDisplay;
export function createBowled(
  rootOrOptions?: HTMLElement | string | BowledOptions,
  options?: BowledOptions,
): BowledDisplay {
  return typeof rootOrOptions === 'string' || rootOrOptions instanceof HTMLElement
    ? new BowledDisplay(rootOrOptions, options)
    : new BowledDisplay(rootOrOptions);
}

/** A canvas the display draws on, hidden from assistive tech. */
function overlay(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.className = 'bowled-canvas';
  c.setAttribute('aria-hidden', 'true');
  return c;
}

function resolveElement(el: Element | string, scope: ParentNode = document): Element {
  if (typeof el !== 'string') return el;
  const found = scope.querySelector(el) ?? document.querySelector(el);
  if (!found) throw new Error(`Bowled: element not found for selector "${el}"`);
  return found;
}

function resolveHtmlElement(el: HTMLElement | string, scope: ParentNode = document): HTMLElement {
  const found = resolveElement(el, scope);
  if (!(found instanceof HTMLElement))
    throw new Error(`Bowled: "${typeof el === 'string' ? el : found.tagName}" is not an HTMLElement`);
  return found;
}
