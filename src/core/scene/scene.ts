import { ASCENT } from '../../font/glyphs.ts';
import type { PaintInfo } from '../../plugin/paint.ts';
import { parseInk, WHITE, type Ink } from '../paint/ink.ts';
import { applyRun, makeRun, NO_EFFECT, type Run } from '../animation/transition.ts';
import { clampRegion, intersect, snapshot, type Region } from '../../shared/region.ts';
import type { Control } from '../../plugin/control.ts';
import type { Effect, Transition } from '../../plugin/transition.ts';
import { controlOf } from '../../registry/controls.ts';
import { Pointer } from '../pointer.ts';
import { drawLayout, fontOf, layoutText, rangeOf, invert, type Font } from '../paint/text.ts';
import { meet, type Clip, type Surface } from '../paint/surface.ts';
import { Anchor, originCell, snap, type Geometry } from '../paint/anchor.ts';
import {
  paintWave,
  RIPPLE_MS,
  cornerOut,
  paintSpot,
  SPOT_MS,
  spotLevel,
  type Ripple,
  type Rounded,
} from './lighting.ts';

/** One retained paint operation. */
export interface Item {
  clip: Clip;
  alpha: number;
  paint(s: Surface, now: number): void;
}

export type { PaintInfo };

export interface Paintable {
  bowledPaint(s: Surface, info: PaintInfo): void;
  /** The painter replaces the children visually (they stay in the DOM and in the a11y tree). */
  bowledOpaque?: boolean;
  /**
   * Draws beyond its box right now: above everything but popovers, unclipped by its ancestors.
   * `Surface.clip` then tells how far it can reach. Dispatch `bowled:layout` when it changes.
   */
  bowledBleed?: boolean;
}

/** Paints an element in local cell coordinates, using the same `PaintInfo` as custom elements. */
export type Painter = (s: Surface, info: PaintInfo, el: Element) => void;

interface Ctx {
  anchor: Anchor;
  clip: Clip;
  alpha: number;
  deco: string;
}

interface Layer {
  z: number;
  run: () => void;
}

/** Elements that answer to hover and presses. */
export const PRESSABLE = 'button,.bowled-btn,summary,[data-bowled-ripple]';

const SKIP = new Set([
  'SCRIPT',
  'STYLE',
  'TEMPLATE',
  'NOSCRIPT',
  'HEAD',
  'LINK',
  'META',
  'TITLE',
  'OPTION',
  'OPTGROUP',
  'DATALIST',
  'IFRAME',
  'OBJECT',
]);
/** Distance from the viewport (CSS px) within which elements are prepared. */
const MARGIN = 160;

/** Walks the live DOM and turns it into a flat display list in paint order. */
export class Scene {
  items: Item[] = [];
  /** Opaque boxes held against the viewport: they must not move with the page lattice. */
  pins: Clip[] = [];
  private page = false;
  origin: DOMRect = new DOMRect();
  /** Lattice cell at the top left of the surface. */
  ox = 0;
  oy = 0;
  pointer = new Pointer();
  runs = new Map<Element, Run>();
  painters: [selector: string, painter: Painter][] = [];
  /** Bumped when layout may have changed (mutation, resize, fonts). */
  epoch = 0;
  reduced = false;
  ink: Ink = WHITE;
  bright: Ink = WHITE;
  ready = false;

  private entered = new WeakSet<Element>();
  private layers: Layer[] = [];
  private ripples = new WeakMap<Element, Ripple[]>();
  /** The element lit by the pointer, and those still fading out. */
  private spots = new Map<Element, { on: boolean; from: number; t: number }>();
  private selection: Range | null = null;
  /** Selected text found by this build, in cells. */
  private marks: { x: number; y: number; w: number; h: number; pad: number; clip: Clip; color: Ink }[] = [];
  private root!: Element;
  private canvas!: Element;
  private cols = 0;
  private rows = 0;
  private pitch = 1;
  private view!: { l: number; t: number; r: number; b: number };
  /** The whole surface, as a clip. */
  private full: Clip = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private now = 0;

  private invalidate: () => void;

  constructor(invalidate: () => void) {
    this.invalidate = invalidate;
  }

  build(
    root: HTMLElement,
    canvas: Element,
    cols: number,
    rows: number,
    pitch: number,
    page: boolean,
    now: number,
  ): void {
    this.items = [];
    this.pins = [];
    this.page = page;
    this.layers = [];
    this.root = root;
    this.canvas = canvas;
    this.cols = cols;
    this.rows = rows;
    this.pitch = pitch;
    this.now = now;
    const o = (this.origin = canvas.getBoundingClientRect());
    this.view = { l: o.left - MARGIN, t: o.top - MARGIN, r: o.right + MARGIN, b: o.bottom + MARGIN };
    const anchor = page
      ? new Anchor(-scrollX, -scrollY, -originCell(scrollX, pitch), -originCell(scrollY, pitch), pitch)
      : new Anchor(o.left, o.top, 0, 0, pitch);
    const sel = document.getSelection();
    this.selection = sel && sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
    const clip = (this.full = { x0: 0, y0: 0, x1: cols, y1: rows });
    this.ox = page ? originCell(scrollX, pitch) : 0;
    this.oy = page ? originCell(scrollY, pitch) : 0;
    this.marks = [];
    this.element(root, { anchor, clip, alpha: 1, deco: '' });
    this.highlight();
  }

  /**
   * Selected text, above everything else. Pieces that meet on a line (text nodes, inline
   * elements) become one highlight, so no column is inverted twice, and only the start of
   * each highlight gets the padding.
   */
  private highlight(): void {
    if (!this.marks.length) return;
    const marks = this.marks.sort((a, b) => a.y - b.y || a.h - b.h || a.x - b.x);
    for (let i = 0; i < marks.length; i++) {
      const m = marks[i],
        prev = marks[i - 1];
      if (prev && prev.y === m.y && prev.h === m.h && m.x <= prev.x + prev.w + 1) {
        const end = m.x + m.w;
        m.x = prev.x + prev.w;
        m.w = Math.max(0, end - m.x);
      } else {
        m.x -= m.pad;
        m.w += m.pad;
      }
    }
    this.push(this.full, 1, (s) => {
      const k = s.clip;
      for (const m of marks) {
        s.clip = m.clip;
        invert(s, m.x, m.y, m.w, m.h, m.color, this.ink);
      }
      s.clip = k;
    });
  }

  ripple(el: Element, dx: number, dy: number, t: number): void {
    const live = this.ripples.get(el)?.filter((r) => t - r.t < RIPPLE_MS) ?? [];
    this.ripples.set(el, [...live, { dx, dy, t }]);
  }

  /** Moves the hover light to an element, or puts it out. Returns whether anything changed. */
  spot(el: Element | null, t: number): boolean {
    const now = el && this.spots.get(el);
    if (now ? now.on : !el && !this.spotted) return false;
    for (const [other, s] of this.spots) {
      if (s.on) this.spots.set(other, { on: false, from: spotLevel(s, t), t });
      else if (t - s.t > SPOT_MS) this.spots.delete(other);
    }
    if (el) this.spots.set(el, { on: true, from: now ? spotLevel(now, t) : 0, t });
    return true;
  }

  /** Whether the pointer lights something, so that its moves need painting. */
  get spotted(): boolean {
    for (const s of this.spots.values()) if (s.on) return true;
    return false;
  }

  /** Stacking: deferred layers paint after the flow, by z-index, then document order. */
  private flush(): void {
    for (let i = 0; i < this.layers.length;) {
      const batch = this.layers.slice(i).sort((a, b) => a.z - b.z);
      i = this.layers.length;
      for (const l of batch) l.run();
    }
  }

  push(clip: Clip, alpha: number, paint: Item['paint']): void {
    if (clip.x1 > clip.x0 && clip.y1 > clip.y0 && alpha > 0.003) this.items.push({ clip, alpha, paint });
  }

  private element(el: Element, ctx: Ctx, layered = false): void {
    if (
      el === this.canvas ||
      SKIP.has(el.nodeName) ||
      (el.nodeName === 'CANVAS' && el.classList.contains('bowled-canvas')) ||
      el.hasAttribute('data-bowled-ignore')
    )
      return;
    const rect = el.getBoundingClientRect();
    const off = this.outside(rect);
    const skippable = off && el !== this.root && el !== document.body && rect.width && rect.height;
    if (skippable && el.scrollHeight <= rect.height + 1 && el.scrollWidth <= rect.width + 1) return;
    const control = controlOf(el),
      replaced = !!control?.replaces;
    if (skippable && replaced) return;

    const cs = getComputedStyle(el);
    const display = cs.display;
    if (display === 'none') return;
    if (display === 'contents') return this.children(el, cs, ctx);
    const clipped = cs.overflowX !== 'visible' || cs.overflowY !== 'visible';
    if (skippable && clipped) return;

    const popover = el.hasAttribute('popover');
    const bleeds = !!(el as Partial<Paintable>).bowledBleed;
    const pinned = cs.position === 'fixed' || cs.position === 'sticky';
    if (!layered && el !== this.root) {
      const z = popover
        ? Infinity
        : bleeds
          ? Number.MAX_VALUE
          : cs.position === 'static'
            ? 0
            : parseInt(cs.zIndex) || (pinned ? 0.5 : 0);
      if (z > 0) {
        this.layers.push({
          z,
          run: () =>
            this.element(
              el,
              popover ? { ...ctx, clip: this.full, alpha: 1 } : bleeds ? { ...ctx, clip: this.full } : ctx,
              true,
            ),
        });
        return;
      }
    }

    const p = this.pitch;
    // see-through boxes are not held still: that would also freeze the page behind them
    const held =
      pinned && this.page && cs.getPropertyValue('--bowled-bg') !== T && (cs.position === 'fixed' || stuck(cs, rect));
    if (pinned) {
      // held boxes are shown through the unmoved copy; the others live on the shifted canvas
      const o = this.page && !held ? this.origin : { left: 0, top: 0 };
      ctx = {
        ...ctx,
        anchor: new Anchor(rect.left, rect.top, snap((rect.left - o.left) / p), snap((rect.top - o.top) / p), p),
      };
      if (cs.position === 'fixed') ctx.clip = this.full;
    }
    const alpha = ctx.alpha * +cs.opacity;
    if (alpha < 0.003) return;
    if (alpha !== ctx.alpha) ctx = { ...ctx, alpha };

    const a = ctx.anchor;
    const g: Geometry = {
      x: a.x(rect.left),
      y: a.y(rect.top),
      w: snap(rect.width / p),
      h: snap(rect.height / p),
      rect,
      anchor: a,
      pitch: p,
    };
    const visible = cs.visibility === 'visible';
    if (held && visible) {
      const pin = intersect(g, ctx.clip);
      if (pin.w && pin.h) this.pins.push({ x0: pin.x, y0: pin.y, x1: pin.x + pin.w, y1: pin.y + pin.h });
    }

    const run = this.reveal(el, rect);
    // buffers live as long as the build, so that frames do not allocate them again
    let before: Uint8Array | null = null,
      region: Region | null = null,
      box: Region | null = null;
    // the whole element, of which the region is what can be seen
    if (run) {
      box = this.area(el, g);
      this.push(ctx.clip, 1, (s) => {
        region = intersect(clampRegion(s, box!), ctx.clip);
        before = snapshot(s, region, before);
      });
    }

    if (visible && !off) {
      this.box(cs, g, ctx);
      const paint = this.custom(el, cs, g, control);
      if (paint) this.push(ctx.clip, ctx.alpha, paint);
    }
    const outer = ctx.clip;
    if (!replaced) {
      if (clipped) {
        const x0 = a.x(rect.left + el.clientLeft),
          y0 = a.y(rect.top + el.clientTop);
        const sl = el.scrollLeft,
          st = el.scrollTop,
          c = ctx.clip;
        const edge = cs.getPropertyValue('--bowled-border') === T ? 0 : 1; // keep content off the drawn border
        const isRootScroller = el === document.body || el === document.documentElement;
        ctx = {
          ...ctx,
          clip: isRootScroller
            ? c
            : meet(c, {
                x0: x0 + edge,
                y0: y0 + edge,
                x1: x0 + snap(el.clientWidth / p) - edge,
                y1: y0 + snap(el.clientHeight / p) - edge,
              }),
          anchor:
            !isRootScroller && (sl || st)
              ? new Anchor(
                  rect.left - sl,
                  rect.top - st,
                  a.x(rect.left) - snap(sl / p),
                  a.y(rect.top) - snap(st / p),
                  p,
                )
              : a,
        };
      }
      // content-visibility keeps boxes measurable although the browser does not show them
      if (!(el as Partial<Paintable>).bowledOpaque && cs.contentVisibility !== 'hidden') this.children(el, cs, ctx);
    }
    // part of the element's own paint: whatever stacks above the element also covers its waves
    if (el !== this.root && visible && !off) this.waves(el, cs, g, outer, ctx.alpha);
    if (el === this.root) {
      this.flush();
      this.waves(el, cs, g, outer, ctx.alpha);
    }

    if (run) {
      this.push(ctx.clip, 1, (s, now) => {
        if (!region || !before) return;
        if (run.start < Infinity) s.again(0, true);
        if (applyRun(s, region, before, run, now, { box: box!, ox: this.ox, oy: this.oy })) {
          if (this.runs.get(el) === run) this.runs.delete(el);
          run.done?.();
          this.invalidate();
        }
      });
    }
  }

  private waves(el: Element, cs: CSSStyleDeclaration, g: Geometry, clip: Clip, alpha: number): void {
    // runs for every visible element on every build: most have neither
    if (!this.ripples.has(el) && !this.spots.has(el)) return;
    const list = this.ripples.get(el)?.filter((r) => this.now - r.t < RIPPLE_MS) ?? [],
      spot = this.spots.get(el);
    if (list.length) this.ripples.set(el, list);
    else this.ripples.delete(el);
    if (!list.length && !spot) return;
    const box = this.area(el, g),
      round = this.rounded(el, cs, g);
    const centres = list.map(({ dx, dy, t }) => ({
      x: g.anchor.x(g.rect.left + dx),
      y: g.anchor.y(g.rect.top + dy),
      t,
    }));
    const light = this.bright & 255;
    this.push(clip, alpha, (s, now) => {
      const area = intersect(clampRegion(s, box), s.clip);
      if (spot) {
        const k = spotLevel(spot, now);
        if (now - spot.t < SPOT_MS) s.again(0);
        if (k > 0 && !s.still) paintSpot(s, area, round, this.pointer.x, this.pointer.y, k * s.alpha, light);
      }
      for (const c of centres) {
        const p = Math.max(0, (now - c.t) / RIPPLE_MS);
        if (p >= 1) continue;
        paintWave(s, area, box, round, c.x, c.y, p, light);
        s.again(0);
      }
    });
  }

  /** Starts enter transitions and returns the element's active run. */
  private reveal(el: Element, r: DOMRect): Run | undefined {
    const enter = el.getAttribute('data-bowled-enter');
    const v = this.view;
    const onScreen = r.bottom > v.t + MARGIN && r.top < v.b - MARGIN && r.right > v.l + MARGIN && r.left < v.r - MARGIN;
    const fresh = enter !== null && this.ready && !this.entered.has(el) && onScreen;
    if (fresh) this.entered.add(el);
    else if (enter !== null && !this.reduced && !this.entered.has(el)) {
      // not started yet: stay dark until it is
      return makeRun(NO_EFFECT, Infinity, 1, 0);
    }
    if (fresh && !this.reduced) {
      const run = makeRun(
        enter || 'dissolve',
        this.now + (+(el.getAttribute('data-bowled-delay') ?? 0) || 0),
        +(el.getAttribute('data-bowled-duration') ?? 0) || undefined,
        this.bright,
      );
      this.runs.set(el, run);
    }
    return this.runs.get(el);
  }

  /** Plays an effect on an element. */
  play(
    el: Element,
    name: string | Effect | Transition,
    now: number,
    duration: number | undefined,
    reverse: boolean,
    from?: [x: number, y: number],
  ): Promise<void> {
    this.entered.add(el);
    if (this.reduced) return Promise.resolve();
    return new Promise((done) => {
      this.runs.get(el)?.done?.();
      const run = makeRun(name, now, duration, this.bright, reverse, done);
      if (from) run.from = [(from[0] - this.origin.left) / this.pitch, (from[1] - this.origin.top) / this.pitch];
      this.runs.set(el, run);
      this.invalidate();
      // elements that are never painted (off screen, removed) must still settle
      setTimeout(
        () => {
          if (this.runs.get(el) === run) this.runs.delete(el);
          done();
        },
        now - performance.now() + run.duration + 200,
      );
    });
  }

  private children(el: Element, cs: CSSStyleDeclaration, ctx: Ctx): void {
    const line = cs.textDecorationLine;
    if (line && line !== 'none' && line !== ctx.deco) ctx = { ...ctx, deco: ctx.deco ? `${ctx.deco} ${line}` : line };
    let font: Font | null = null,
      color: Ink = 0;
    // a closed <details> hides its content in a pseudo element: the children's own styles do not tell
    const closed = el.nodeName === 'DETAILS' && !(el as HTMLDetailsElement).open;
    const first = closed ? el.querySelector(':scope > summary') : el.firstChild;
    for (let n: Node | null = first; n; n = closed ? null : n.nextSibling) {
      if (n.nodeType === 1) this.element(n as Element, ctx);
      else if (n.nodeType === 3 && cs.visibility === 'visible') {
        font ??= fontOf(cs, this.pitch);
        color ||= parseInk(cs.color, this.ink);
        this.text(n as Text, cs, font, color, ctx);
      }
    }
  }

  private text(node: Text, cs: CSSStyleDeclaration, font: Font, color: Ink, ctx: Ctx): void {
    // before the blank check: a space between two inline elements is part of the highlight too
    this.selected(node, cs, font, color, ctx);
    if (!/\S/.test(node.data)) return;
    const box = rangeOf(node, 0, node.length).getBoundingClientRect();
    if (!box.width || this.outside(box)) return;
    const { anchor: a, deco, clip, alpha } = ctx,
      p = this.pitch;
    const layout = layoutText(node, box, cs, font, p, this.epoch);
    const left = box.left,
      top = box.top;
    this.push(clip, alpha, (s) => drawLayout(s, layout, left, top, a.x, a.y, font, color));

    if (deco) {
      const rects = rangeOf(node, 0, node.length).getClientRects();
      const cells = new Int32Array(rects.length * 4);
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i],
          o = i * 4;
        cells[o] = a.x(r.left);
        cells[o + 1] = a.y(r.top);
        cells[o + 2] = snap(r.width / p);
        cells[o + 3] = snap(r.height / p);
      }
      const ul = deco.includes('underline'),
        lt = deco.includes('line-through');
      this.push(clip, alpha, (s) => {
        for (let i = 0; i < cells.length; i += 4) {
          const x = cells[i],
            y = cells[i + 1],
            w = cells[i + 2],
            h = cells[i + 3],
            base = font.bowled ? ASCENT * font.scale : Math.round(h * 0.8);
          if (ul) s.rect(x, y + base + (font.scale > 1 ? font.scale : 1), w, font.scale, color);
          if (lt) s.rect(x, y + Math.round(base * 0.67), w, font.scale, color);
        }
      });
    }
  }

  private selected(node: Text, cs: CSSStyleDeclaration, font: Font, color: Ink, { anchor: a, clip }: Ctx): void {
    const sel = this.selection;
    if (!sel || !sel.intersectsNode(node) || cs.userSelect === 'none') return;
    const start = node === sel.startContainer ? sel.startOffset : 0;
    const end = node === sel.endContainer ? sel.endOffset : node.length;
    if (end <= start) return;
    const p = this.pitch;
    // the advance ends with the letter spacing: as much again on the left centres the text in its highlight
    const pad = font.bowled ? font.scale : 1;
    for (const r of rangeOf(node, start, end).getClientRects())
      if (r.width >= p / 2)
        this.marks.push({
          x: a.x(r.left),
          y: a.y(r.top),
          w: snap(r.width / p),
          h: snap(r.height / p),
          pad,
          clip,
          color,
        });
  }

  /** Whether a box lies entirely beyond the margin around the view. */
  private outside(r: DOMRect): boolean {
    const v = this.view;
    return r.bottom < v.t || r.top > v.b || r.right < v.l || r.left > v.r;
  }

  /** The box effects run on: the element's, or the whole surface for the root. */
  private area(el: Element, g: Geometry): Region {
    return el === this.root ? { x: 0, y: 0, w: this.cols, h: this.rows } : g;
  }

  /** The element's box with its corner radius, for effects that must stay inside the corners. */
  private rounded(el: Element, cs: CSSStyleDeclaration, g: Geometry): Rounded {
    const r = el === this.root ? 0 : Math.max(0, parseInt(cs.getPropertyValue('--bowled-radius')) || 0);
    return { x: g.x, y: g.y, w: g.w, h: g.h, r };
  }

  /** Backgrounds, borders and focus rings, all driven by custom properties. */
  private box(cs: CSSStyleDeclaration, g: Geometry, ctx: Ctx): void {
    const bg = cs.getPropertyValue('--bowled-bg'),
      border = cs.getPropertyValue('--bowled-border');
    const outline = cs.getPropertyValue('--bowled-outline'),
      rule = cs.getPropertyValue('--bowled-rule');
    if (bg === T && border === T && outline === T && rule === T) return;
    const cur = parseInk(cs.color, this.ink);
    const cBg = bg === T ? 0 : parseInk(bg, cur),
      cBorder = border === T ? 0 : parseInk(border, cur);
    const cOut = outline === T ? 0 : parseInk(outline, cur),
      cRule = rule === T ? 0 : parseInk(rule, cur);
    if (!((cBg | cBorder | cOut | cRule) >> 8)) return;
    const shade = cBg >> 8 ? parseFloat(cs.getPropertyValue('--bowled-shade')) || 0 : 0;
    const radius = parseInt(cs.getPropertyValue('--bowled-radius')) || 0,
      dash = parseInt(cs.getPropertyValue('--bowled-dash')) || 0;
    const { x, y, w, h } = g;
    this.push(ctx.clip, ctx.alpha, (s) => {
      if (cBg >> 8) s.fill(x, y, w, h, cBg, { radius, shade });
      if (cBorder >> 8) s.frame(x, y, w, h, cBorder, { radius, dash });
      if (cRule >> 8)
        for (let i = 0; i < w; i += dash ? dash * 2 : w)
          s.line(x + i, y + h - 1, x + i + (dash || w) - 1, y + h - 1, cRule);
    });
    if (cOut >> 8)
      this.push(ctx.clip, ctx.alpha, (s) =>
        s.frame(x - 2, y - 2, w + 4, h + 4, cOut, { radius: radius ? radius + 2 : 0, dash: 2 }),
      );
  }

  private custom(
    el: Element,
    cs: CSSStyleDeclaration,
    g: Geometry,
    control: Control | undefined,
  ): Item['paint'] | null {
    // read now: it must agree with the stacking this build gave the element
    const bleeds = !!(el as Partial<Paintable>).bowledBleed;
    const local = (fn: (s: Surface, info: PaintInfo) => void): Item['paint'] => {
      const ink = parseInk(cs.color, this.ink),
        { scale, bold } = fontOf(cs, this.pitch);
      return (s, now) => {
        const clip = bleeds ? s.clip : meet(s.clip, { x0: g.x, y0: g.y, x1: g.x + g.w, y1: g.y + g.h });
        if (clip.x1 <= clip.x0 || clip.y1 <= clip.y0) return;
        // Custom painters write into the shared framebuffer, so preserve the pixels
        // outside rounded corners before they paint and restore them afterwards.
        const round = this.rounded(el, cs, g);
        const corners: [number, number][] = [];
        if (el.matches('bowled-anim') && round.r > 0) {
          const r = Math.min(round.r, Math.ceil(Math.min(g.w, g.h) / 2));
          for (let y = clip.y0; y < clip.y1; y++) {
            if (y - g.y >= r && y - g.y < g.h - r) continue;
            for (let x = clip.x0; x < clip.x1; x++) {
              if (cornerOut(x - g.x, y - g.y, round)) {
                const i = y * s.w + x;
                corners.push([i, s.buf[i]]);
              }
            }
          }
        }
        s.with({ ox: g.x, oy: g.y, clip }, () =>
          fn(s, {
            w: g.w,
            h: g.h,
            now: s.still ? 0 : now,
            ink,
            scale,
            bold,
            pointer: this.pointer.local(el, g.x, g.y),
          }),
        );
        for (const [i, value] of corners) s.buf[i] = value;
      };
    };
    for (const [sel, painter] of this.painters) if (el.matches(sel)) return local((s, info) => painter(s, info, el));
    if ('bowledPaint' in el) return local((s, info) => (el as unknown as Paintable).bowledPaint(s, info));
    if (!control) return null;
    return control.paint(el, {
      cs,
      g,
      ink: parseInk(cs.color, this.ink),
      base: this.ink,
      epoch: this.epoch,
      invalidate: this.invalidate,
      pointer: () => this.pointer.local(el, g.x, g.y),
    });
  }
}

const T = 'rgba(0, 0, 0, 0)';

/** Whether a sticky box is currently held at the top or bottom of the viewport. */
function stuck(cs: CSSStyleDeclaration, rect: DOMRect): boolean {
  return rect.top <= parseFloat(cs.top) + 0.5 || rect.bottom >= innerHeight - parseFloat(cs.bottom) - 0.5;
}
