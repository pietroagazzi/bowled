/// <reference lib="esnext.disposable" preserve="true" />

import { Renderer } from './renderer.ts';
import { lightBuffer, Surface } from './surface.ts';

export interface BowledOptions {
  /** Resolution in OLED pixels. Give both, or neither to fill the container. */
  width?: number;
  height?: number;
  /**
   * CSS pixels per OLED pixel. Without it a filling panel uses 4, and a fixed resolution is scaled
   * by the largest whole factor that fits the container.
   */
  pitch?: number;
  /** Loops wait while no part of the panel is in the window, `true` by default. */
  pauseHidden?: boolean;
}

/** The pointer, in OLED pixels. */
export interface PointerState {
  x: number;
  y: number;
  down: boolean;
  inside: boolean;
}

export interface BowledEvents {
  down: PointerState;
  move: PointerState;
  up: PointerState;
  /** The resolution changed: draw again. */
  resize: { width: number; height: number };
}

type Listeners = { [E in keyof BowledEvents]: Set<(event: BowledEvents[E]) => void> };

/**
 * An OLED panel on the page. Draw with the methods of `Surface`, then call `display()`.
 *
 * Two buffers: the one drawn on, which persists, and the one on screen. `display()` copies what
 * changed from the first to the second; only those rows are uploaded, once per frame at most.
 */
export class Bowled extends Surface {
  readonly canvas: HTMLCanvasElement;
  readonly pointer: PointerState = { x: 0, y: 0, down: false, inside: false };
  /** Effective CSS pixels per OLED pixel. */
  pitch = 1;

  private container: HTMLElement;
  private renderer: Renderer;
  private options: BowledOptions;
  private front = lightBuffer(0);
  /** Rows [from, to) of `front` not on screen yet. */
  private from = Infinity;
  private to = 0;
  private frame = 0;
  private looping = false;
  private loops = new Set<() => void>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private listeners: Listeners = { down: new Set(), move: new Set(), up: new Set(), resize: new Set() };
  private abort = new AbortController();
  private observer?: ResizeObserver;
  private viewport?: IntersectionObserver;
  private hidden = false;
  /** Inline styles the panel changed on the container: what they were, and what it made them. */
  private changed: { name: 'position' | 'overflowX' | 'overflowY'; from: string; to: string }[] = [];
  /** `touch-action` of the canvas before the pointer was listened to. */
  private touchAction = '';

  constructor(target: HTMLElement | string = document.body, options: BowledOptions = {}) {
    super();
    if ((options.width === undefined) !== (options.height === undefined))
      throw new TypeError('Bowled: give both "width" and "height", or neither');
    const container = typeof target === 'string' ? document.querySelector<HTMLElement>(target) : target;
    if (!container) throw new Error(`Bowled: element not found for selector "${target}"`);
    this.container = container;
    const whole = (name: 'width' | 'height') => {
      const n = options[name];
      if (n === undefined) return n;
      if (!(Math.round(n) >= 1 && n < Infinity)) throw new RangeError(`Bowled: "${name}" must be at least 1 pixel`);
      return Math.round(n);
    };
    this.options = {
      width: whole('width'),
      height: whole('height'),
      // read at every fit: a getter may answer differently once the window has changed
      get pitch() {
        return options.pitch;
      },
    };
    this.canvas = document.createElement('canvas');
    this.renderer = new Renderer(this.canvas);
    this.place();
    this.listen();
    this.fit();
    if (options.pauseHidden ?? true) {
      this.viewport = new IntersectionObserver((entries) => {
        this.hidden = !entries[entries.length - 1].isIntersecting;
      });
      this.viewport.observe(this.canvas);
    }
  }

  /** Shows what has been drawn. */
  display(): this {
    if (this.abort.signal.aborted) return this;
    // most pixels do not change between frames: compare four at a time
    const a = new Uint32Array(this.front.buffer),
      b = new Uint32Array(this.buffer.buffer);
    let first = -1,
      last = -1;
    for (let k = 0; k < a.length; k++) {
      if (a[k] === b[k]) continue;
      a[k] = b[k];
      if (first < 0) first = k;
      last = k;
    }
    if (first >= 0) {
      this.from = Math.min(this.from, Math.floor((first * 4) / this.width));
      this.to = Math.max(this.to, Math.min(this.height, Math.floor((last * 4 + 3) / this.width) + 1));
      // a loop flushes by itself, at the end of its frame
      if (!this.looping) this.frame ||= requestAnimationFrame(this.flush);
    }
    return this;
  }

  /**
   * Calls `fn` once per frame, with the milliseconds since the start and since the last call.
   * Returns the function that stops it.
   */
  loop(fn: (time: number, delta: number) => void, { fps = 0 }: { fps?: number } = {}): () => void {
    let request = 0,
      start: number | undefined,
      last: number | undefined,
      due = 0;
    const step = fps ? 1000 / fps : 0;
    const tick = (now: number) => {
      start ??= now;
      // asked for first: a frame that throws must not be the last
      request = requestAnimationFrame(tick);
      if (this.hidden) {
        // the wait is not one long frame
        last = undefined;
        return;
      }
      // frames come a little early or late: without the slack a capped rate would skip one in two
      if (last === undefined || now >= due - 2) {
        // counted from when the frame was due, not from when it came: the rate holds on any display
        due = last === undefined || now - due > step ? now + step : due + step;
        const delta = last === undefined ? 0 : now - last;
        last = now;
        this.looping = true;
        try {
          fn(now - start, delta);
        } finally {
          this.looping = false;
          this.flush();
        }
      }
    };
    const stop = () => {
      cancelAnimationFrame(request);
      this.loops.delete(stop);
    };
    if (!this.abort.signal.aborted) {
      this.loops.add(stop);
      request = requestAnimationFrame(tick);
    }
    return stop;
  }

  /** Arduino's `delay`, to be awaited. After `destroy()` it never resolves, which ends the script. */
  delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
      if (this.abort.signal.aborted) return;
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        resolve();
      }, ms);
      this.timers.add(timer);
    });
  }

  /** Listens to the pointer or to resizes. Returns the function that stops listening. */
  on<E extends keyof BowledEvents>(type: E, listener: (event: BowledEvents[E]) => void): () => void {
    const set: Set<(event: BowledEvents[E]) => void> = this.listeners[type];
    const { style } = this.canvas;
    // a panel that reacts to touch must not scroll the page under the finger
    if (type !== 'resize' && !this.reacts()) {
      this.touchAction = style.touchAction;
      style.touchAction = 'none';
    }
    set.add(listener);
    return () => {
      if (set.delete(listener) && type !== 'resize' && !this.reacts()) style.touchAction = this.touchAction;
    };
  }

  /** Whether anything listens to the pointer. */
  private reacts(): boolean {
    const { down, move, up } = this.listeners;
    return down.size + move.size + up.size > 0;
  }

  /** A copy of the last frame submitted with display(), in panel coordinates. */
  snapshot(): Surface {
    const frame = new Surface(this.width, this.height);
    frame.buffer.set(this.front);
    return frame;
  }

  /** Copies what is on screen to a new canvas, at its size on screen or at one image pixel per OLED pixel. */
  capture({ scaled = true }: { scaled?: boolean } = {}): HTMLCanvasElement {
    if (this.abort.signal.aborted) throw new Error('Bowled: the display was destroyed');
    const { width: w, height: h, front } = this,
      out = document.createElement('canvas');
    if (scaled) {
      out.width = this.canvas.width;
      out.height = this.canvas.height;
      // display() reaches the screen on the next frame: the canvas may still hold the previous one
      this.renderer.draw(front, 0, h);
      out.getContext('2d')!.drawImage(this.canvas, 0, 0);
    } else {
      out.width = w;
      out.height = h;
      const ctx = out.getContext('2d')!,
        image = ctx.createImageData(w, h),
        rgba = new Uint32Array(image.data.buffer);
      for (let i = 0; i < front.length; i++) rgba[i] = 0xff000000 | (front[i] * 0x010101);
      ctx.putImageData(image, 0, 0);
    }
    return out;
  }

  destroy(): void {
    if (this.abort.signal.aborted) return;
    this.abort.abort();
    this.observer?.disconnect();
    this.viewport?.disconnect();
    for (const stop of this.loops) stop();
    for (const timer of this.timers) clearTimeout(timer);
    cancelAnimationFrame(this.frame);
    this.renderer.dispose();
    this.canvas.remove();
    const { style } = this.container;
    // what the app has set in the meantime is not ours to undo
    for (const { name, from, to } of this.changed) if (style[name] === to) style[name] = from;
    if (!style.length) this.container.removeAttribute('style');
  }

  [Symbol.dispose](): void {
    this.destroy();
  }

  private flush = (): void => {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (this.to <= this.from) return;
    this.renderer.draw(this.front, this.from, this.to);
    this.from = Infinity;
    this.to = 0;
  };

  /** A fixed resolution with a fixed pitch is an ordinary block; otherwise the container gives the size. */
  private place(): void {
    const { container, canvas, options } = this,
      style = canvas.style;
    style.display = 'block';
    if (options.width === undefined || options.pitch === undefined) {
      if (container === document.body) style.position = 'fixed';
      else {
        style.position = 'absolute';
        const set = (name: (typeof this.changed)[number]['name'], to: string) => {
          this.changed.push({ name, from: container.style[name], to });
          container.style[name] = to;
        };
        if (getComputedStyle(container).position === 'static') set('position', 'relative');
        set('overflowX', 'hidden');
        set('overflowY', 'hidden');
      }
      style.left = style.top = '0';
    }
    container.append(canvas);
  }

  private fit(): void {
    const { options, container, canvas } = this,
      dpr = devicePixelRatio || 1,
      body = container === document.body;
    const boxW = body ? document.documentElement.clientWidth : container.clientWidth,
      boxH = !body ? container.clientHeight : options.width === undefined ? this.tallest() : innerHeight;
    // a container out of sight has no size: shrinking to nothing would lose the picture
    if (this.width && (options.width === undefined || options.pitch === undefined) && (!boxW || !boxH)) return;
    let width = options.width,
      height = options.height,
      device: number;
    if (options.pitch !== undefined || width === undefined)
      device = Math.max(1, Math.round((options.pitch ?? 4) * dpr));
    else device = Math.max(1, Math.floor(Math.min((boxW * dpr) / width, (boxH * dpr) / height!)));
    this.pitch = device / dpr;
    width ??= Math.max(1, Math.ceil(boxW / this.pitch));
    height ??= Math.max(1, Math.ceil(boxH / this.pitch));

    if (options.width !== undefined && options.pitch === undefined) {
      // centred on whole device pixels, or the pixels would blur
      canvas.style.left = `${Math.max(0, Math.floor((boxW * dpr - width * device) / 2)) / dpr}px`;
      canvas.style.top = `${Math.max(0, Math.floor((boxH * dpr - height * device) / 2)) / dpr}px`;
    }

    // zooming the page can change the pitch alone
    canvas.style.width = `${width * this.pitch}px`;
    canvas.style.height = `${height * this.pitch}px`;
    const resized = width !== this.width || height !== this.height;
    if (!resized && canvas.width === width * device) return;
    if (resized) {
      this.front = keep(this.front, this.width, width, height);
      const drawn = keep(this.buffer, this.width, width, height);
      this.allocate(width, height);
      this.buffer.set(drawn);
    }
    this.renderer.resize(width, height, device);
    this.from = 0;
    this.to = height;
    // at once: a resized canvas is blank until drawn
    this.flush();
    if (resized) this.emit('resize', { width, height });
  }

  /** Height of the page with the browser's bars out of the way: a panel that fills it must not resize as they move. */
  private tallest(): number {
    const { canvas } = this,
      { height } = canvas.style;
    canvas.style.height = '100lvh';
    const tall = canvas.clientHeight;
    canvas.style.height = height;
    return tall || innerHeight;
  }

  /** Moving to a screen of another density need not resize the window. */
  private watchDensity(): void {
    matchMedia(`(resolution: ${devicePixelRatio}dppx)`).addEventListener(
      'change',
      () => {
        this.fit();
        // a query only tells when its own density is left
        this.watchDensity();
      },
      { once: true, signal: this.abort.signal },
    );
  }

  private listen(): void {
    const { signal } = this.abort,
      { canvas, pointer } = this;
    addEventListener('resize', () => this.fit(), { signal });
    this.watchDensity();
    if (this.options.width === undefined || this.options.pitch === undefined) {
      this.observer = new ResizeObserver(() => this.fit());
      this.observer.observe(this.container);
    }
    const update = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      pointer.x = Math.floor(((e.clientX - r.left) / r.width) * this.width);
      pointer.y = Math.floor(((e.clientY - r.top) / r.height) * this.height);
    };
    const on = (type: string, handle: (e: PointerEvent) => void) =>
      canvas.addEventListener(type, handle as EventListener, { signal });
    const pressed = new Set<number>();
    const release = (e: PointerEvent) => {
      if (!pressed.delete(e.pointerId)) return;
      update(e);
      pointer.down = pressed.size > 0;
      this.emit('up', { ...pointer });
    };
    on('pointerdown', (e) => {
      if (e.button !== 0) return;
      pressed.add(e.pointerId);
      update(e);
      pointer.down = pointer.inside = true;
      // a drag that leaves the panel still ends on it
      canvas.setPointerCapture(e.pointerId);
      this.emit('down', { ...pointer });
    });
    on('pointermove', (e) => {
      // a context menu can swallow the end of a press
      if (!(e.buttons & 1)) release(e);
      update(e);
      pointer.inside = pointer.x >= 0 && pointer.y >= 0 && pointer.x < this.width && pointer.y < this.height;
      this.emit('move', { ...pointer });
    });
    for (const type of ['pointerup', 'pointercancel']) on(type, release);
    on('pointerleave', () => {
      pointer.inside = false;
    });
  }

  private emit<E extends keyof BowledEvents>(type: E, event: BowledEvents[E]): void {
    for (const listener of this.listeners[type] as Set<(event: BowledEvents[E]) => void>) listener(event);
  }
}

/** A copy of a picture at a new size, keeping the part both sizes have. */
function keep(src: Uint8Array, from: number, width: number, height: number): Uint8Array<ArrayBuffer> {
  const out = lightBuffer(width * height),
    rows = from ? Math.min(height, src.length / from) : 0;
  for (let y = 0; y < rows; y++) out.set(src.subarray(y * from, y * from + Math.min(from, width)), y * width);
  return out;
}

/** Turns an element (default: the page) into a Bowled OLED panel. */
export const createBowled = (target?: HTMLElement | string, options?: BowledOptions): Bowled =>
  new Bowled(target, options);
