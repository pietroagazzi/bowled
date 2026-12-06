import { ASCENT, EM, LINE, advance, glyph } from '../../font/glyphs.ts';
import { FAMILY, FAMILY_MONO, loadFace } from '../../font/ttf.ts';
import { scratch } from './image.ts';
import { ink, luma, BLACK, type Ink } from './ink.ts';
import { glyphMask, type Mask, type Surface, type TextOptions } from './surface.ts';

export interface Font extends TextOptions {
  /** True when the element uses the built-in bitmap family. */
  bowled: boolean;
  scale: number;
  bold: boolean;
  mono: boolean;
  italic: boolean;
  /** Font size in cells. */
  size: number;
  /** Height of one line of text in cells, from the top `drawLine` draws at. */
  lead: number;
  /** Canvas font shorthand at cell resolution, built-in family stripped. */
  css: string;
}

const fonts = new Map<string, Font>();
const FAMILY_RE = new RegExp(`^["']?(?:${FAMILY}|(${FAMILY_MONO}))["']?(?:,|$)`);
let lastFamily = '',
  lastSize = '',
  lastWeight = '',
  lastStyle = '',
  lastPitch = 0,
  lastFont: Font | null = null;

export function fontOf(cs: CSSStyleDeclaration, pitch: number): Font {
  const family = cs.fontFamily,
    fontSize = cs.fontSize,
    fontWeight = cs.fontWeight,
    fontStyle = cs.fontStyle;
  if (
    lastFont &&
    pitch === lastPitch &&
    family === lastFamily &&
    fontSize === lastSize &&
    fontWeight === lastWeight &&
    fontStyle === lastStyle
  )
    return lastFont;
  const key = `${family}|${fontSize}|${fontWeight}|${fontStyle}|${pitch}`;
  let f = fonts.get(key);
  if (!f) {
    const size = parseFloat(fontSize) / pitch;
    const m = FAMILY_RE.exec(family);
    const weight = +fontWeight || 400,
      italic = fontStyle !== 'normal';
    f = {
      bowled: !!m,
      scale: Math.max(1, Math.round(size / EM)),
      mono: !!m?.[1],
      bold: weight >= 600,
      italic,
      size,
      lead: m ? LINE * Math.max(1, Math.round(size / EM)) : size * 1.2,
      css: `${italic ? 'italic ' : ''}${weight} ${size}px ${(m ? family.slice(m[0].length) : family) || 'sans-serif'}`,
    };
    if (f.mono) void loadFace(true, f.bold); // rarely needed: built on first use
    fonts.set(key, f);
  }
  lastFamily = family;
  lastSize = fontSize;
  lastWeight = fontWeight;
  lastStyle = fontStyle;
  lastPitch = pitch;
  return (lastFont = f);
}

interface Raster {
  w: number;
  h: number;
  ascent: number;
  data: Uint16Array;
}
const rasters = new Map<string, Raster>();

/** Forgets rasterised text (a web font may have replaced its fallback). */
export const clearRasters = (): void => rasters.clear();

/** Any text in any font, rasterised at one sample per OLED pixel (fallback glyphs, web fonts). */
function raster(str: string, font: Font, width: number): Raster {
  const key = `${font.css}|${Math.round(width * 4)}|${str}`;
  let r = rasters.get(key);
  if (r) return r;
  let ctx = scratch(1, 1);
  ctx.font = font.css;
  const m = ctx.measureText(str);
  const ascent = Math.ceil(Math.max(m.fontBoundingBoxAscent, m.actualBoundingBoxAscent));
  const h = ascent + Math.ceil(Math.max(m.fontBoundingBoxDescent, m.actualBoundingBoxDescent)) + 1;
  const natural = m.width || 1,
    k = width > 0 ? width / natural : 1;
  const w = Math.max(1, Math.ceil(natural * k) + 2);
  ctx = scratch(w, h);
  ctx.font = font.css;
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'alphabetic';
  ctx.setTransform(k, 0, 0, 1, 0, 0);
  ctx.fillText(str, 0, ascent);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const px = ctx.getImageData(0, 0, w, h).data,
    data = new Uint16Array(w * h);
  for (let i = 0; i < data.length; i++) {
    const o = i * 4,
      a = px[o + 3];
    data[i] = ink(luma(px[o], px[o + 1], px[o + 2]), a < 70 ? 0 : Math.min(255, a * 1.5) | 0);
  }
  r = { w, h, ascent, data };
  if (rasters.size > 800) rasters.clear();
  rasters.set(key, r);
  return r;
}

/** Width of each code unit's left edge, in fractional cells (length + 1 entries). */
export function offsets(str: string, font: Font): number[] {
  const out = [0];
  let x = 0,
    ctx: CanvasRenderingContext2D | null = null;
  for (const ch of str) {
    const g = font.bowled ? glyph(ch) : null;
    if (g) x += advance(g, font.bold, font.mono) * (font.size / EM);
    else {
      if (!ctx) {
        ctx = scratch(1, 1);
        ctx.font = font.css;
      }
      x += ctx.measureText(ch).width;
    }
    for (let i = 0; i < ch.length; i++) out.push(x);
  }
  return out;
}

/**
 * Emoji, and the joiners, selectors and modifiers that build them. The panel has no colour
 * pictures: the font keeps a chosen set of symbols, and emoji are left dark.
 */
const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}\u200D\u20E3\uFE0E\uFE0F]/u;

/** In the bitmap font, drawn by the canvas, or not drawn at all. */
type Kind = 'bitmap' | 'raster' | 'skip';

const kindOf = (ch: string, font: Font): Kind =>
  font.bowled && glyph(ch) ? 'bitmap' : EMOJI.test(ch) ? 'skip' : 'raster';

/** Splits into runs that are entirely inside or outside the bitmap font, leaving emoji out. */
function* runs(str: string, font: Font): Generator<[start: number, text: string, bitmap: boolean]> {
  let start = 0,
    i = 0,
    state: Kind | null = null;
  for (const ch of str) {
    const k = kindOf(ch, font);
    if (state !== null && k !== state) {
      if (state !== 'skip') yield [start, str.slice(start, i), state === 'bitmap'];
      start = i;
    }
    state = k;
    i += ch.length;
  }
  if (state !== null && state !== 'skip') yield [start, str.slice(start), state === 'bitmap'];
}

/**
 * A run of text ready to draw: in the bitmap font, the mask of every glyph and where it goes;
 * otherwise the raster, made on first draw. Text is painted every frame while anything moves,
 * so this work is done once per layout instead.
 */
interface Glyphs {
  text: string;
  /** Width in cells, for runs the canvas draws. */
  width: number;
  masks?: Mask[];
  xs?: Int32Array;
  raster?: Raster;
}

function glyphsOf(text: string, bitmap: boolean, width: number, font: Font): Glyphs {
  if (!bitmap) return { text, width };
  const k = font.size / EM,
    masks: Mask[] = [],
    xs: number[] = [];
  let dx = 0;
  for (const ch of text) {
    const m = glyphMask(ch, font.scale, font.bold, font.italic)!;
    masks.push(m);
    xs.push(Math.round(dx) + (font.mono ? m.bx : 0));
    dx += advance(glyph(ch)!, font.bold, font.mono) * k;
  }
  return { text, width, masks, xs: Int32Array.from(xs) };
}

function drawGlyphs(s: Surface, g: Glyphs, x: number, y: number, font: Font, color: Ink): void {
  if (g.masks) {
    const { masks, xs } = g;
    for (let i = 0; i < masks.length; i++) s.mask(masks[i], x + xs![i], y, color);
    return;
  }
  const r = (g.raster ??= raster(g.text, font, g.width));
  const top = font.bowled ? y + ASCENT * font.scale - r.ascent : y;
  s.stencil(x, top, r.w, r.h, r.data, color);
}

/** A single line of text outside the DOM flow (input values, markers…), laid out once. */
export interface Line {
  /** Left edge of each code unit, in fractional cells (length + 1 entries). */
  offsets: number[];
  runs: { x: number; glyphs: Glyphs }[];
}

export function lineOf(str: string, font: Font): Line {
  const off = offsets(str, font),
    out: Line['runs'] = [];
  for (const [i, text, bitmap] of runs(str, font))
    out.push({ x: Math.round(off[i]), glyphs: glyphsOf(text, bitmap, off[i + text.length] - off[i], font) });
  return { offsets: off, runs: out };
}

/** Draws a line; pass a `Line` from `lineOf` when it is drawn more than once. */
export function drawLine(s: Surface, line: string | Line, x: number, y: number, font: Font, color: Ink): void {
  if (typeof line === 'string') line = lineOf(line, font);
  for (const r of line.runs) drawGlyphs(s, r.glyphs, x + r.x, y, font, color);
}

interface Word {
  dx: number;
  dy: number;
  glyphs: Glyphs;
}

export interface TextLayout {
  epoch: number;
  data: string;
  font: Font;
  ls: string;
  tt: string;
  w: number;
  h: number;
  words: Word[];
}

const layouts = new WeakMap<Text, TextLayout>();
let range: Range | undefined;

export function rangeOf(node: Node, start: number, end: number): Range {
  range ??= document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  return range;
}

function transform(str: string, how: string): string {
  const out =
    how === 'uppercase'
      ? str.toUpperCase()
      : how === 'lowercase'
        ? str.toLowerCase()
        : how === 'capitalize'
          ? str.replace(/(^|\s)\S/g, (c) => c.toUpperCase())
          : str;
  return out.length === str.length ? out : str; // keep DOM offsets valid (ß → SS)
}

/**
 * Where the browser put each word of a text node, relative to the node's bounding box.
 * Cached: scrolling or repainting costs a single rect read per text node.
 */
export function layoutText(
  node: Text,
  box: DOMRect,
  cs: CSSStyleDeclaration,
  font: Font,
  pitch: number,
  epoch: number,
): TextLayout {
  const ls = cs.letterSpacing,
    tt = cs.textTransform;
  const old = layouts.get(node);
  // fonts are cached per pitch, so the same font also means the same pitch
  if (
    old &&
    old.epoch === epoch &&
    old.font === font &&
    old.data === node.data &&
    old.w === box.width &&
    old.h === box.height &&
    old.ls === ls &&
    old.tt === tt
  )
    return old;
  const words: Word[] = [];
  const spaced = ls !== 'normal' && parseFloat(ls) !== 0;
  const data = transform(node.data, tt);
  const add = (start: number, text: string, bitmap: boolean) => {
    const rects = rangeOf(node, start, start + text.length).getClientRects();
    if (!rects.length) return;
    const chars = Array.from(text);
    if (chars.length > 1 && (spaced || rects[rects.length - 1].top - rects[0].top > 1)) {
      let i = start; // letter-spaced, or broken in the middle: place every character
      for (const ch of chars) {
        add(i, ch, bitmap);
        i += ch.length;
      }
      return;
    }
    const r = rects[0];
    if (r.width)
      words.push({ dx: r.left - box.left, dy: r.top - box.top, glyphs: glyphsOf(text, bitmap, r.width / pitch, font) });
  };
  for (const m of data.matchAll(/\S+/g))
    for (const [i, text, bitmap] of runs(m[0], font)) add(m.index + i, text, bitmap);
  const layout = { epoch, data: node.data, font, ls, tt, w: box.width, h: box.height, words };
  layouts.set(node, layout);
  return layout;
}

/** Draws a laid-out text node. `qx, qy` snap CSS pixels to cells. */
export function drawLayout(
  s: Surface,
  l: TextLayout,
  left: number,
  top: number,
  qx: (v: number) => number,
  qy: (v: number) => number,
  font: Font,
  color: Ink,
): void {
  for (const w of l.words) drawGlyphs(s, w.glyphs, qx(left + w.dx), qy(top + w.dy), font, color);
}

/** Inverse video, as a character display would select text. */
export function invert(s: Surface, x: number, y: number, w: number, h: number, ink: Ink, fallback: Ink): void {
  const paper = (ink & 255) > 40 ? ink : fallback;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) s.px(x + i, y + j, s.get(x + i, y + j) > 40 ? BLACK : paper);
}
