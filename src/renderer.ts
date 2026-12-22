export interface Look {
  /** Pixel side as a fraction of the pitch. */
  dot: number;
  shape: 'square' | 'round';
  /** Light of unlit pixels, 0-1. */
  off: number;
}

/**
 * Lit side of a pixel and its offset in the cell, in whole device pixels: a fractional edge would
 * be drawn grey, and the gap would never be black. An odd gap leaves its extra pixel after the dot.
 */
export function dotBox(pitch: number, dot: number): { side: number; inset: number } {
  // on a cell of two device pixels a forced gap would put out three quarters of the light
  const least = dot < 1 && pitch > 2 ? 1 : 0,
    gap = Math.min(pitch - 1, Math.max(least, Math.round(pitch * (1 - dot))));
  return { side: pitch - gap, inset: gap >> 1 };
}

/** Turns a framebuffer (1 texel per OLED pixel) into square, spaced pixels. */
export interface Renderer {
  readonly kind: 'webgl' | '2d';
  /** `pitch` is in device pixels and integer, so every pixel rasterises identically. */
  resize(cols: number, rows: number, pitch: number): void;
  /** Uploads rows [y0, y1) and redraws. */
  draw(pixels: Uint8Array, y0: number, y1: number, look: Look): void;
  dispose(): void;
}

const VERT = `#version 300 es
void main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0,1);}`;

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D u;uniform vec2 g;uniform float p,d,i,o,roundDot;out vec4 c;
void main(){
  vec2 f=vec2(gl_FragCoord.x,g.y*p-gl_FragCoord.y),k=floor(f/p);
  float t=texelFetch(u,ivec2(k),0).r;
  // side and inset are whole device pixels, so a square is fully lit or dark; only round dots have soft edges
  float r=.5*d;
  vec2 v=abs(f-k*p-i-r),e=step(v,vec2(r));
  float a=mix(e.x*e.y,clamp(r-length(v)+.5,0.,1.),roundDot);
  c=vec4(vec3(max(t,o)*a),1);
}`;

class WebGLRenderer implements Renderer {
  readonly kind = 'webgl';
  private gl: WebGL2RenderingContext;
  private canvas: HTMLCanvasElement;
  private uni: Record<string, WebGLUniformLocation | null> = {};
  private texture: WebGLTexture | null = null;
  private cols = 0;
  private rows = 0;
  private pitch = 1;
  private source: Uint8Array | null = null;
  private last: Look | null = null;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.gl = gl;
    this.canvas = canvas;
    this.init();
    canvas.addEventListener('webglcontextlost', this.lost);
    canvas.addEventListener('webglcontextrestored', this.restored);
  }

  private lost = (e: Event): void => e.preventDefault();

  private restored = (): void => {
    this.init();
    this.texture = null;
    const pixels = this.source;
    this.resize(this.cols, this.rows, this.pitch);
    if (pixels && this.last) this.draw(pixels, 0, this.rows, this.last);
  };

  private init(): void {
    const gl = this.gl,
      prog = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, VERT],
      [gl.FRAGMENT_SHADER, FRAG],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost())
      throw new Error(gl.getProgramInfoLog(prog) || 'shader link failed');
    gl.useProgram(prog);
    this.uni = Object.fromEntries(
      ['g', 'p', 'd', 'i', 'o', 'roundDot'].map((n) => [n, gl.getUniformLocation(prog, n)]),
    );
    gl.bindVertexArray(gl.createVertexArray());
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  resize(cols: number, rows: number, pitch: number): void {
    const gl = this.gl;
    this.cols = cols;
    this.rows = rows;
    this.pitch = pitch;
    // each assignment reallocates the drawing buffer
    if (this.canvas.width !== cols * pitch) this.canvas.width = cols * pitch;
    if (this.canvas.height !== rows * pitch) this.canvas.height = rows * pitch;
    gl.viewport(0, 0, cols * pitch, rows * pitch);
    if (this.texture) gl.deleteTexture(this.texture);
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, cols, rows);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform2f(this.uni.g, cols, rows);
    gl.uniform1f(this.uni.p, pitch);
    this.source = null;
  }

  draw(pixels: Uint8Array, y0: number, y1: number, look: Look): void {
    const gl = this.gl,
      u = this.uni;
    if (this.source !== pixels) {
      this.source = pixels;
      y0 = 0;
      y1 = this.rows;
    }
    this.last = look;
    if (y1 > y0) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y0, this.cols, y1 - y0, gl.RED, gl.UNSIGNED_BYTE, pixels, y0 * this.cols);
    }
    const { side, inset } = dotBox(this.pitch, look.dot);
    gl.uniform1f(u.d, side);
    gl.uniform1f(u.i, inset);
    gl.uniform1f(u.roundDot, look.shape === 'round' ? 1 : 0);
    gl.uniform1f(u.o, look.off);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    this.canvas.removeEventListener('webglcontextlost', this.lost);
    this.canvas.removeEventListener('webglcontextrestored', this.restored);
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** Fallback: nearest-neighbour upscale, then stamp the pixel mask. */
class Canvas2DRenderer implements Renderer {
  readonly kind = '2d';
  private ctx: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;
  private low = document.createElement('canvas');
  private lowCtx: CanvasRenderingContext2D;
  private image: ImageData | null = null;
  private out32: Uint32Array | null = null;
  private mask: CanvasPattern | null = null;
  private maskKey = '';
  private pitch = 1;
  private lastOff = -1;
  private lut = new Uint32Array(256);
  /** The low-resolution copy must be converted whole: after a resize, or after the browser dropped it. */
  private stale = true;
  private source: Uint8Array | null = null;
  private last: Look | null = null;

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    const lowCtx = this.low.getContext('2d');
    if (!ctx || !lowCtx) throw new Error('Canvas 2D unavailable');
    this.canvas = canvas;
    this.ctx = ctx;
    this.lowCtx = lowCtx;
    // each canvas is restored on its own, in any order
    for (const c of [canvas, this.low]) c.addEventListener('contextrestored', this.restored);
  }

  /** Nothing else would redraw a picture that does not change. */
  private restored = (): void => {
    this.stale = true;
    this.maskKey = '';
    if (this.source && this.last) this.draw(this.source, 0, this.low.height, this.last);
  };

  resize(cols: number, rows: number, pitch: number): void {
    this.pitch = pitch;
    this.low.width = cols;
    this.low.height = rows;
    this.image = this.lowCtx.createImageData(cols, rows);
    this.out32 = new Uint32Array(this.image.data.buffer);
    this.canvas.width = cols * pitch;
    this.canvas.height = rows * pitch;
    this.stale = true;
    this.source = null;
  }

  /** Only rows `y0`–`y1` changed: the rest of the low-resolution copy is still right. */
  draw(pixels: Uint8Array, y0: number, y1: number, look: Look): void {
    this.source = pixels;
    this.last = look;
    const { ctx, low, pitch: p } = this,
      { width: w, height: h } = this.canvas;
    const key = `${p}/${look.dot}/${look.shape}`;
    if (key !== this.maskKey) {
      const tile = Object.assign(document.createElement('canvas'), { width: p, height: p });
      const t = tile.getContext('2d')!;
      const { side, inset } = dotBox(p, look.dot);
      if (look.shape === 'round') {
        t.beginPath();
        t.arc(inset + side / 2, inset + side / 2, side / 2, 0, 2 * Math.PI);
        t.fill();
      } else t.fillRect(inset, inset, side, side);
      this.mask = ctx.createPattern(tile, 'repeat');
      this.maskKey = key;
    }
    const out = this.out32!,
      cols = low.width;
    const off = Math.round(look.off * 255);
    if (off !== this.lastOff) {
      this.lastOff = off;
      for (let v = 0; v < 256; v++) this.lut[v] = 0xff000000 | ((v > off ? v : off) * 0x010101);
      this.stale = true;
    }
    if (this.stale) [y0, y1, this.stale] = [0, low.height, false];
    const lut = this.lut;
    for (let i = y0 * cols, end = y1 * cols; i < end; i++) out[i] = lut[pixels[i]];
    if (y1 > y0) this.lowCtx.putImageData(this.image!, 0, 0, 0, y0, cols, y1 - y0);
    ctx.globalCompositeOperation = 'copy';
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(low, 0, 0, w, h);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = this.mask!;
    ctx.fillRect(0, 0, w, h);
    // opaque like the WebGL output: the page must not show between the pixels
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
  }

  dispose(): void {
    for (const c of [this.canvas, this.low]) c.removeEventListener('contextrestored', this.restored);
  }
}

/** `canvas()` must return a fresh canvas: a failed WebGL attempt can taint the first one. */
export function createRenderer(
  canvas: () => HTMLCanvasElement,
  prefer: 'auto' | 'webgl' | '2d' = 'auto',
): { renderer: Renderer; canvas: HTMLCanvasElement } {
  if (prefer !== '2d') {
    try {
      const c = canvas();
      return { renderer: new WebGLRenderer(c), canvas: c };
    } catch (e) {
      if (prefer === 'webgl') throw e;
    }
  }
  const c = canvas();
  return { renderer: new Canvas2DRenderer(c), canvas: c };
}
