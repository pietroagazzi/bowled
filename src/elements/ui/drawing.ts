import type { DrawCallback } from '../canvas.ts';
import type { Mesh } from '../model/mesh.ts';
import type { MeshName } from '../../registry/surfaces.ts';
import type { Shade } from '../model/raster.ts';
import type { ProgramName } from '../../registry/programs.ts';
import { h, sized, type Common, type Sized, type Tags } from './common.ts';

export interface AnimProps extends Sized {
  fps?: number;
  speed?: number;
  paused?: boolean;
}

export const anim = (program: ProgramName, p: AnimProps = {}): Tags['bowled-anim'] =>
  h('bowled-anim', p, '', {}, { program, ...sized(p), fps: p.fps, speed: p.speed, paused: p.paused });

export interface ModelProps extends Sized {
  shade?: Shade;
  spin?: number;
  zoom?: number;
  static?: boolean;
  /** Zoomed, grows past its box over the rest of the display. */
  bleed?: boolean;
}

/** An object to hold: the name of a surface, or a mesh of your own. */
export const model = (mesh: MeshName | Mesh, p: ModelProps = {}): Tags['bowled-model'] =>
  h('bowled-model', p, '', typeof mesh === 'string' ? {} : { geometry: mesh }, {
    mesh: typeof mesh === 'string' ? mesh : undefined,
    shade: p.shade,
    spin: p.spin,
    zoom: p.zoom,
    static: p.static,
    bleed: p.bleed,
    ...sized(p),
  });

export interface SpriteProps extends Common {
  frameWidth?: number;
  fps?: number;
  paused?: boolean;
  scale?: number;
  label?: string;
}

/** Frame animation: a sprite-sheet URL, or an array of `#` / `.` frames. */
export const sprite = (source: string | string[][], p: SpriteProps = {}): Tags['bowled-sprite'] =>
  h('bowled-sprite', p, '', typeof source === 'string' ? {} : { frames: source }, {
    src: typeof source === 'string' ? source : undefined,
    'frame-width': p.frameWidth,
    fps: p.fps,
    paused: p.paused,
    scale: p.scale,
    label: p.label,
  });

export const canvas = (draw: DrawCallback, p: Sized & { fps?: number } = {}): Tags['bowled-canvas'] =>
  Object.assign(h('bowled-canvas', p, '', {}, { ...sized(p), fps: p.fps }), { draw });

export const marquee = (content: string, p: Common & { speed?: number } = {}): Tags['bowled-marquee'] =>
  h('bowled-marquee', p, '', {}, { speed: p.speed }, content);
