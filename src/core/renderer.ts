export interface Look {
  /** Pixel side as a fraction of the pitch. */
  dot: number;
  shape: 'square' | 'round';
  /** Bloom strength, 0 = none. */
  glow: number;
  /** Light of unlit pixels, 0-1. */
  off: number;
  /** Lamp: centre and radius in cells, light left outside it (1 = no lamp). */
  lamp: [x: number, y: number, radius: number, ambient: number];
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
uniform sampler2D u;uniform vec2 g;uniform float p,d,b,o,roundDot;uniform vec4 m;out vec4 c;
void main(){
  vec2 f=vec2(gl_FragCoord.x,g.y*p-gl_FragCoord.y),k=floor(f/p);
  float t=texelFetch(u,ivec2(k),0).r;
  float r=.5*p*d;
  // coverage per axis: fractional edges stay even, and square corners stay square
  vec2 e=clamp(r-abs(f-(k+.5)*p)+.5,0.,1.);
  float a=mix(e.x*e.y,clamp(r-length(f-(k+.5)*p)+.5,0.,1.),roundDot);
  // the lamp lights whole pixels, so even its edge is made of pixels
  float l=length(k+.5-m.xy)/m.z,s=m.w<1.?exp(-l*l):0.,n=mix(m.w,1.,s);
  float q=max(t,o*(m.w<1.?1.+1.6*s:1.));
  float h=0.;
  if(b>0.){vec2 v=f/(p*g);h=textureLod(u,v,1.2).r*.55+textureLod(u,v,2.6).r*.45;
    // unlit pixels inside bright areas (inverse text) must stay dark to be legible
    h*=h*b*(1.-.85*smoothstep(.2,.4,h)*(1.-t));}
  c=vec4(vec3(n*(q*a+h*(1.-a*.6))),1);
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
  private mipDirty = false;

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
      ['g', 'p', 'd', 'b', 'o', 'm', 'roundDot'].map((n) => [n, gl.getUniformLocation(prog, n)]),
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
    gl.texStorage2D(gl.TEXTURE_2D, Math.min(4, Math.floor(Math.log2(Math.max(cols, rows))) + 1), gl.R8, cols, rows);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform2f(this.uni.g, cols, rows);
    gl.uniform1f(this.uni.p, pitch);
    this.source = null;
    this.mipDirty = false;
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
      this.mipDirty = true;
    }
    if (look.glow > 0 && this.mipDirty) {
      gl.generateMipmap(gl.TEXTURE_2D);
      this.mipDirty = false;
    }
    gl.uniform1f(u.d, look.dot);
    gl.uniform1f(u.roundDot, look.shape === 'round' ? 1 : 0);
    gl.uniform1f(u.b, look.glow);
    gl.uniform1f(u.o, look.off);
    gl.uniform4fv(u.m, look.lamp);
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
  private lamp: CanvasGradient | null = null;
  private lampKey = '';
  private pitch = 1;
  private lastOff = -1;
  private lut = new Uint32Array(256);
  /** The low-resolution copy must be converted whole: after a resize, or after the browser dropped it. */
  private stale = true;

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    const lowCtx = this.low.getContext('2d');
    if (!ctx || !lowCtx) throw new Error('Canvas 2D unavailable');
    this.canvas = canvas;
    this.ctx = ctx;
    this.lowCtx = lowCtx;
    this.low.addEventListener('contextrestored', () => {
      this.stale = true;
    });
  }

  resize(cols: number, rows: number, pitch: number): void {
    this.pitch = pitch;
    this.low.width = cols;
    this.low.height = rows;
    this.image = this.lowCtx.createImageData(cols, rows);
    this.out32 = new Uint32Array(this.image.data.buffer);
    this.canvas.width = cols * pitch;
    this.canvas.height = rows * pitch;
    this.stale = true;
  }

  /** Only rows `y0`–`y1` changed: the rest of the low-resolution copy is still right. */
  draw(pixels: Uint8Array, y0: number, y1: number, look: Look): void {
    const { ctx, low, pitch: p } = this,
      { width: w, height: h } = this.canvas;
    const key = `${p}/${look.dot}/${look.shape}`;
    if (key !== this.maskKey) {
      const tile = Object.assign(document.createElement('canvas'), { width: p, height: p });
      const t = tile.getContext('2d')!;
      const side = p * look.dot;
      if (look.shape === 'round') {
        t.beginPath();
        t.arc(p / 2, p / 2, side / 2, 0, 2 * Math.PI);
        t.fill();
      } else t.fillRect((p - side) / 2, (p - side) / 2, side, side);
      this.mask = ctx.createPattern(tile, 'repeat');
      this.maskKey = key;
    }
    const out = this.out32!,
      cols = low.width;
    const off = Math.round(look.off * 255),
      [lx, ly, radius, ambient] = look.lamp;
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
    // opaque like the WebGL output: the page must not show between the pixels, and the lamp's multiply needs black to darken
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    if (look.glow > 0) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(1, look.glow * 0.2);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(low, 0, 0, w, h);
      ctx.globalAlpha = 1;
    }
    if (ambient < 1) {
      const lampKey = `${lx},${ly},${radius},${ambient},${p}`;
      if (lampKey !== this.lampKey) {
        const span = 2.5,
          lamp = (this.lamp = ctx.createRadialGradient(lx * p, ly * p, 0, lx * p, ly * p, radius * span * p));
        for (let k = 0; k <= 12; k++) {
          const x = k / 12,
            u = x * span,
            s = k === 12 ? 0 : Math.exp(-u * u),
            v = Math.round(255 * (ambient + (1 - ambient) * s));
          lamp.addColorStop(x, `rgb(${v},${v},${v})`);
        }
        this.lampKey = lampKey;
      }
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = this.lamp!;
      ctx.fillRect(0, 0, w, h);
    }
  }

  dispose(): void {}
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
