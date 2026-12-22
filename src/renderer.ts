/** Light of unlit pixels, 0-255. */
const OFF = 14;

/** Turns a framebuffer (1 byte per OLED pixel) into square pixels: a nearest-neighbour upscale. */
export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;
  private low = document.createElement('canvas');
  private lowCtx: CanvasRenderingContext2D;
  private image: ImageData | null = null;
  private out32: Uint32Array | null = null;
  private lut = Uint32Array.from({ length: 256 }, (_, v) => 0xff000000 | (Math.max(v, OFF) * 0x010101));
  /** The low-resolution copy must be converted whole: after a resize, or after the browser dropped it. */
  private stale = true;
  private source: Uint8Array | null = null;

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
    if (this.source) this.draw(this.source, 0, this.low.height);
  };

  /** `pitch` is in device pixels and integer, so every pixel rasterises identically. */
  resize(cols: number, rows: number, pitch: number): void {
    this.low.width = cols;
    this.low.height = rows;
    this.image = this.lowCtx.createImageData(cols, rows);
    this.out32 = new Uint32Array(this.image.data.buffer);
    this.canvas.width = cols * pitch;
    this.canvas.height = rows * pitch;
    this.stale = true;
    this.source = null;
  }

  /** Only rows [y0, y1) changed: the rest of the low-resolution copy is still right. */
  draw(pixels: Uint8Array, y0: number, y1: number): void {
    this.source = pixels;
    const { ctx, low } = this,
      { width: w, height: h } = this.canvas,
      out = this.out32!,
      cols = low.width;
    if (this.stale) [y0, y1, this.stale] = [0, low.height, false];
    const lut = this.lut;
    for (let i = y0 * cols, end = y1 * cols; i < end; i++) out[i] = lut[pixels[i]];
    if (y1 > y0) this.lowCtx.putImageData(this.image!, 0, 0, 0, y0, cols, y1 - y0);
    ctx.globalCompositeOperation = 'copy';
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(low, 0, 0, w, h);
  }

  dispose(): void {
    for (const c of [this.canvas, this.low]) c.removeEventListener('contextrestored', this.restored);
  }
}
