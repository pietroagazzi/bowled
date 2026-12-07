/** Full end-to-end suite in Chromium, with portable smoke tests in Firefox and WebKit. */
import assert from 'node:assert/strict';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, firefox, webkit } from 'playwright-core';

const engine = process.env.BOWLED_ENGINE ?? 'chromium';

// the whole library on `window`: `lib` for the core, `els` for the elements, `plug` for plugin authors
const bundle = (
  await build({
    stdin: {
      contents: `import * as lib from './index.ts'; import * as els from './elements/index.ts'; import * as plug from './plugin/index.ts'; Object.assign(window, { lib, els, plug });`,
      resolveDir: fileURLToPath(new URL('../src', import.meta.url)),
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    target: 'es2022',
    write: false,
  })
).outputFiles[0].text;
const browser = await (engine === 'chromium'
  ? chromium.launch({ channel: process.env.BOWLED_BROWSER ?? 'chrome' })
  : { firefox, webkit }[engine].launch());
// tests build their DOM from script, so an empty page is enough
const server = http
  .createServer((_q, r) => {
    r.setHeader('content-type', 'text/html');
    r.end('<!doctype html><html lang="en"><meta charset="utf-8"><title>Bowled</title><body></body></html>');
  })
  .listen(0);
const url = `http://localhost:${server.address().port}/`;
const other = http
  .createServer((_q, r) => {
    r.setHeader('content-type', 'image/svg+xml'); // another origin, no CORS headers
    r.end(
      '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>',
    );
  })
  .listen(0);
const foreign = `http://127.0.0.1:${other.address().port}/x.svg`;

let failed = 0,
  executed = 0;
const only = process.argv[2];
async function test(name, fn, { context = {}, options = {}, html = '', portable = false } = {}) {
  if ((engine !== 'chromium' && !portable) || (only && !name.includes(only))) return;
  const displayOptions = engine === 'chromium' ? options : { renderer: '2d', ...options };
  executed++;
  const ctx = await browser.newContext({ viewport: { width: 800, height: 600 }, ...context });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.stack));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  try {
    await page.goto(url);
    await page.addScriptTag({ content: bundle });
    await page.evaluate(
      ([html, o]) => {
        document.body.innerHTML = html;
        window.bowled = o.root
          ? lib.createBowled(o.root, { boot: false, ...o })
          : lib.createBowled({ boot: false, ...o });
        /** Bounding box, in cells, of lit pixels inside a CSS rect. */
        window.lit = (rect, min = 60) => {
          const s = bowled.surface,
            p = bowled.pitch;
          // half cells go down, as in the library: Math.round would skip the first painted row
          const cell = (v) => Math.floor(v / p + 0.5 - 1 / 1024);
          let x0 = 1e9,
            x1 = -1,
            y0 = 1e9,
            y1 = -1,
            n = 0;
          for (let y = Math.max(0, cell(rect.top)); y < Math.min(s.h, cell(rect.bottom)); y++)
            for (let x = Math.max(0, cell(rect.left)); x < Math.min(s.w, cell(rect.right)); x++) {
              const c = s.buf[y * s.w + x];
              if (Math.max(c & 255, (c >> 8) & 255, (c >> 16) & 255) < min) continue;
              n++;
              x0 = Math.min(x0, x);
              x1 = Math.max(x1, x);
              y0 = Math.min(y0, y);
              y1 = Math.max(y1, y);
            }
          return { x0, x1, y0, y1, n };
        };
        window.tick = (n = 3) =>
          new Promise((r) => {
            const f = () => (n-- ? requestAnimationFrame(f) : r());
            f();
          });
        return bowled.ready;
      },
      [html, displayOptions],
    );
    await page.evaluate(() => tick(4));
    await fn(page);
    assert.deepEqual(errors, []);
    console.log(`✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`✗ ${name}\n  ${e.message?.split('\n').join('\n  ')}`);
  } finally {
    await ctx.close();
  }
}

const P = '<p id="a" style="margin:0">Hello àèì gjpqy</p>';

await test(
  'text: DOM advances are whole cells and dots sit exactly under them',
  async (page) => {
    const r = await page.evaluate(() => {
      const t = a.firstChild,
        p = bowled.pitch,
        out = [];
      for (let i = 0; i < t.length; i++) {
        const g = document.createRange();
        g.setStart(t, i);
        g.setEnd(t, i + 1);
        const b = g.getBoundingClientRect();
        const gl = lib.glyph(t.data[i]);
        out.push({ ch: t.data[i], left: b.left / p, width: b.width / p, lit: lit(b), w: gl.w });
      }
      return out;
    });
    for (const c of r) {
      assert.equal(c.width, 6, c.ch);
      // narrow glyphs are centred in the five columns of the monospace cell
      const start = c.left + ((5 - c.w) >> 1);
      if (c.ch === ' ') assert.equal(c.lit.n, 0);
      else
        (assert.equal(c.lit.x0, start, `${c.ch} left edge`),
          assert.equal(c.lit.x1, start + c.w - 1, `${c.ch} right edge`));
    }
  },
  { html: P },
);

for (const renderer of ['webgl', '2d'])
  await test(
    `pixels: square, spaced, on one page-wide lattice (${renderer})`,
    async (page) => {
      assert.equal(await page.evaluate(() => bowled.rendererKind), renderer);
      await page.waitForTimeout(300);
      const png = (await page.screenshot()).toString('base64');
      const d = await page.evaluate(async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext(
          '2d',
        );
        c.drawImage(img, 0, 0);
        const px = c.getImageData(0, 0, img.width, img.height).data,
          at = (x, y) => Math.max(...px.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3));
        let corner = 0,
          centre = 0,
          minCentre = 255,
          minCorner = 255,
          off = 0;
        const s = bowled.surface,
          p = 8;
        for (let y = 1; y < 74; y++)
          for (let x = 1; x < 99; x++) {
            corner = Math.max(corner, at(x * p, y * p), at(x * p + p - 1, y * p + p - 1));
            const on = s.buf[y * s.w + x] >>> 0,
              v = at(x * p + 4, y * p + 4);
            // fully lit only: large text has soft grey edges on purpose
            if (on > 240) {
              minCentre = Math.min(minCentre, v);
              // one device pixel in from the corner: a round pixel would be dark here
              minCorner = Math.min(minCorner, at(x * p + 1, y * p + 1));
            } else if (!on) off = Math.max(off, v);
            centre = Math.max(centre, v);
          }
        return { corner, centre, minCentre, minCorner, off };
      }, png);
      assert.ok(d.corner < 180, `gaps between pixels must show: ${JSON.stringify(d)}`);
      assert.ok(d.minCentre > 190, `lit pixels must be bright: ${JSON.stringify(d)}`);
      assert.ok(d.minCorner > 190, `lit pixels must be square: ${JSON.stringify(d)}`);
      assert.ok(d.off > 5 && d.off < 40, `unlit pixels must be faintly visible: ${JSON.stringify(d)}`);
    },
    { html: `<h1>Title</h1>${P}<button>Go</button>`, options: { renderer, pitch: 8, glow: 0 } },
  );

/** Largest distance between channels over every pixel of a PNG. */
const hue = (page, png) =>
  page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext(
      '2d',
    );
    c.drawImage(img, 0, 0);
    const d = c.getImageData(0, 0, img.width, img.height).data;
    let max = 0,
      light = 0;
    for (let i = 0; i < d.length; i += 4) {
      max = Math.max(max, Math.abs(d[i] - d[i + 1]), Math.abs(d[i + 1] - d[i + 2]));
      light = Math.max(light, d[i]);
    }
    return { max, light };
  }, png.toString('base64'));
const loud = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="20" height="20" fill="#f00"/><rect x="20" width="20" height="20" fill="#0af"/></svg>')}`;

for (const renderer of ['webgl', '2d'])
  await test(
    `black and white: no hue from any source (${renderer})`,
    async (page) => {
      await page.waitForTimeout(700);
      await page.locator('#f').fill('red');
      await page.keyboard.press('Control+a');
      await page.mouse.move(60, 60);
      const shots = [await page.screenshot()];
      await page.evaluate(() => {
        bowled.ripple(200, 200);
      });
      for (let i = 0; i < 3; i++) {
        await page.waitForTimeout(200);
        shots.push(await page.screenshot());
      }
      for (const s of shots) {
        const h = await hue(page, s);
        assert.ok(h.max === 0 && h.light > 100, JSON.stringify(h));
      }
    },
    {
      options: { renderer, light: true },
      html: `<p style="color:red">Red <b style="color:#0f0">green</b> <i style="color:hsl(220 90% 60%)">blue</i> 😀🚀🍎</p>
    <div style="--bowled-bg:tomato;--bowled-border:lime;width:200px;height:40px"></div>
    <img src="${loud}" width="80" height="40" alt=""><img src="${foreign}" width="80" height="40" alt=""><svg width="80" height="40"><circle cx="20" cy="20" r="18" fill="#f0f"/></svg>
    <input id="f" required style="color:orange"><input type="color" value="#ff0000"><input type="date"><input type="file"><input type="checkbox" checked><progress></progress><meter value=".2"></meter>
    <div data-bowled-ignore style="color:red;background:#0af">native</div><bowled-anim program="contour"></bowled-anim><bowled-anim program="plasma"></bowled-anim>`,
    },
  );

await test(
  'select: the open list is black and white, in dots, and keyboard driven',
  async (page) => {
    await page.locator('#s').click();
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => s.matches(':open')));
    const h = await hue(page, await page.screenshot());
    assert.equal(h.max, 0);
    assert.match(await page.evaluate(() => getComputedStyle(s.options[1]).fontFamily), /^"?Bowled Mono/);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => s.value), 'Two');
    await page.evaluate(() => tick());
    assert.ok(await page.evaluate(() => lit(s.getBoundingClientRect()).n > 40));
  },
  { html: '<select id="s"><option>One<option>Two<option>Three</select>' },
);

await test(
  'selection: one padded highlight per line, native text stays hidden under decorations',
  async (page) => {
    const r = await page.evaluate(async () => {
      const q = a.getBoundingClientRect(),
        box = { left: q.left - 40, right: q.right + 40, top: q.top, bottom: q.bottom };
      const text = lit(box);
      getSelection().selectAllChildren(a);
      await tick(4);
      const hl = lit(box);
      // every column of the highlight is lit on its top row: no gap, no column inverted twice
      const s = bowled.surface,
        gaps = [];
      for (let x = hl.x0; x <= hl.x1; x++) if (s.buf[hl.y0 * s.w + x] < 60) gaps.push(x);
      const native = ['u', 's', 'a'].map((t) => getComputedStyle(a.querySelector(t), '::selection').color);
      return { text, hl, gaps, native };
    });
    assert.equal(r.hl.x0, r.text.x0 - 1, 'one cell before the first letter');
    assert.equal(r.hl.x1 - r.text.x1, 1, 'and one after the last');
    assert.deepEqual(r.gaps, []);
    assert.deepEqual(r.native, Array(3).fill('rgba(0, 0, 0, 0)'));
  },
  {
    html: '<p id="a" style="margin:0 0 0 40px">ab <a href="#">cd</a> <u>ef</u> <s>gh</s> mn</p>',
    options: { persistence: 0, ripple: false },
  },
);

await test(
  'emoji: left dark, the symbols of the font still drawn',
  async (page) => {
    const n = await page.evaluate(() => [lit(e.getBoundingClientRect()).n, lit(f.getBoundingClientRect()).n]);
    assert.equal(n[0], 0);
    assert.ok(n[1] > 20);
  },
  { html: '<p style="margin:0"><span id="e">😀🚀🇮🇹👍🏽</span> <span id="f">★♥✓</span></p>', options: { persistence: 0 } },
);

await test(
  'tones: two levels means strictly black and white, even after scrolling',
  async (page) => {
    const r = await page.evaluate(async () => {
      const out = [];
      for (const y of [0, 101]) {
        scrollTo(0, y);
        await tick(4);
        out.push([...new Set(bowled.surface.buf)].sort((a, b) => a - b).join());
      }
      bowled.configure({ tones: 4 });
      await tick(4);
      return [...out, [...new Set(bowled.surface.buf)].sort((a, b) => a - b).join()];
    });
    assert.deepEqual(r, ['0,255', '0,255', '0,85,170,255']);
  },
  {
    html: `<h1>Title</h1>${P}<div style="--bowled-bg:#888;--bowled-shade:1;width:300px;height:100px"></div><img width="160" height="80" alt="" src="${loud}"><p class="bowled-dim">Half-light</p><p style="font-family:Georgia">Georgia</p><p class="bowled-bright">Bright</p><div style="height:900px"></div>`,
    options: { tones: 2, persistence: 0 },
  },
);

await test(
  'lamp: follows pointer and focus without repainting, rests when still',
  async (page) => {
    await page.mouse.move(100, 100);
    await page.waitForTimeout(900);
    const a = await page.evaluate(() => ({ f: bowled.stats.frames, l: bowled.look.lamp, p: bowled.pitch }));
    assert.deepEqual(a.l.slice(0, 2), [100 / a.p, 100 / a.p]);
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => bowled.stats.frames), a.f, 'idle once arrived');
    const bright = async (x, y) => {
      const h = await page.screenshot({ clip: { x: x - 8, y: y - 8, width: 16, height: 16 } });
      return (await hue(page, h)).light;
    };
    assert.ok((await bright(100, 100)) > (await bright(700, 560)) + 60);
    await page.keyboard.press('Tab');
    await page.waitForTimeout(900);
    const b = await page.evaluate(() => ({ l: bowled.look.lamp, r: k.getBoundingClientRect(), p: bowled.pitch }));
    assert.ok(Math.abs(b.l[0] * b.p - (b.r.x + b.r.width / 2)) < b.p);
    await page.evaluate(() => bowled.configure({ light: false }));
    await page.waitForTimeout(900);
    assert.equal(await page.evaluate(() => bowled.look.lamp[3]), 1);
  },
  {
    html: '<div style="--bowled-bg:#fff;position:absolute;inset:0"></div><button id="k" style="position:absolute;left:600px;top:500px">Ok</button>',
    options: { light: { radius: 50, ambient: 0.4 } },
  },
);

await test(
  'idle: no frames when nothing moves',
  async (page) => {
    await page.waitForTimeout(800);
    const a = await page.evaluate(() => bowled.stats.frames);
    await page.waitForTimeout(1200);
    assert.equal(await page.evaluate(() => bowled.stats.frames), a);
  },
  {
    html: `<h1>Still</h1>${P}<button>Go</button><input value="x"><progress value=".4"></progress><p data-bowled-enter="ink" style="margin-top:700px">below</p>`,
  },
);

await test(
  'selection: native drag, painted as inverse video',
  async (page) => {
    const b = await page.locator('#a').boundingBox();
    const p = await page.evaluate(() => bowled.pitch);
    const before = await page.evaluate(() => lit(a.getBoundingClientRect()).n);
    await page.mouse.move(b.x + 1, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + Math.round(28.25 * p), b.y + b.height / 2, { steps: 5 });
    await page.mouse.up();
    await page.evaluate(() => tick());
    assert.match(await page.evaluate(() => getSelection().toString()), /^Hello ?$/);
    const after = await page.evaluate(
      () =>
        lit({
          left: 0,
          right: 26 * bowled.pitch,
          top: a.getBoundingClientRect().top,
          bottom: a.getBoundingClientRect().bottom,
        }).n,
    );
    assert.ok(after > before, `${before} → ${after}`);
  },
  { html: P, portable: true },
);

await test(
  'input: typing, caret, password, horizontal scroll',
  async (page) => {
    await page.locator('#i').click();
    await page.keyboard.type('hello');
    await page.evaluate(() => tick());
    const box = () =>
      page.evaluate(() => {
        const r = i.getBoundingClientRect(),
          u = bowled.pitch;
        return lit({ left: r.left + 5 * u, right: r.right - 3 * u, top: r.top + 2 * u, bottom: r.bottom - 2 * u });
      });
    const one = await box();
    assert.ok(one.n > 30);
    await page.keyboard.type(' to every one of you, people');
    await page.evaluate(() => tick());
    assert.ok(await page.evaluate(() => i.scrollLeft > 0));
    const two = await box();
    assert.ok(two.n > one.n && two.x1 <= (await page.evaluate(() => i.getBoundingClientRect().right / bowled.pitch)));
    const pw = await page.evaluate(() => {
      const r = p.getBoundingClientRect(),
        u = bowled.pitch;
      return lit({ left: r.left + 5 * u, right: r.right - 3 * u, top: r.top + 2 * u, bottom: r.bottom - 2 * u }).n;
    });
    assert.equal(pw, 3 * 9, 'three bullets of nine dots');
    // blink: caret dots come and go without a rAF loop
    await page.waitForTimeout(200);
    const f0 = await page.evaluate(() => bowled.stats.frames);
    await page.waitForTimeout(1500);
    const f1 = await page.evaluate(() => bowled.stats.frames);
    assert.ok(f1 > f0 && f1 - f0 < 60, `caret frames ${f1 - f0}`);
  },
  { html: '<input id="i" style="width:240px"><input id="p" type="password" value="abc">', portable: true },
);

await test(
  'textarea: wraps and places every character like the browser',
  async (page) => {
    const r = await page.evaluate(() => {
      const b = t.getBoundingClientRect(),
        u = bowled.pitch;
      return lit({ left: b.left + 2 * u, right: b.right - 2 * u, top: b.top + 2 * u, bottom: b.bottom - 2 * u });
    });
    assert.ok(r.y1 - r.y0 > 24, 'more than two lines');
    await page.locator('#t').focus();
    await page.keyboard.press('Control+a');
    await page.evaluate(() => tick());
    const s = await page.evaluate(() => {
      const b = t.getBoundingClientRect(),
        u = bowled.pitch;
      return lit({ left: b.left + 2 * u, right: b.right - 2 * u, top: b.top + 2 * u, bottom: b.bottom - 2 * u }).n;
    });
    assert.ok(s > r.n);
  },
  {
    html: '<textarea id="t" style="width:calc(var(--bowled-px)*75);height:calc(var(--bowled-px)*60)">one two three four five six seven</textarea>',
  },
);

await test(
  'button: mouse, keyboard, focus ring, hover',
  async (page) => {
    await page.evaluate(() => {
      window.n = 0;
      b.onclick = () => window.n++;
    });
    await page.locator('#b').click();
    await page.mouse.move(700, 500);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await page.waitForTimeout(100);
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => n), 2);
    assert.ok(await page.evaluate(() => b.matches(':focus-visible')));
    await page.evaluate(() => tick());
    const ring = await page.evaluate(() => {
      const r = b.getBoundingClientRect(),
        u = bowled.pitch;
      return lit({ left: r.left - 2 * u, right: r.left - u, top: r.top, bottom: r.bottom }).n;
    });
    assert.ok(ring > 2, 'focus ring');
  },
  { html: '<div style="padding:40px"><button id="b">Press</button><button>Other</button></div>' },
);

await test(
  'scroll: relative pixel positions never jitter',
  async (page) => {
    const gaps = await page.evaluate(async () => {
      const out = new Set(),
        fixed = [];
      for (let y = 0; y < 60; y += 1) {
        scrollTo(0, y);
        await tick(2);
        const A = lit({
          left: 0,
          right: 400,
          top: a.getBoundingClientRect().top - 8,
          bottom: a.getBoundingClientRect().bottom + 8,
        });
        const B = lit({
          left: 400,
          right: 800,
          top: b.getBoundingClientRect().top - 8,
          bottom: b.getBoundingClientRect().bottom + 8,
        });
        const F = lit(f.getBoundingClientRect());
        out.add(B.y0 - A.y0);
        // surface rows live on the shifted canvas: add its offset to get the screen position
        fixed.push(F.y0 * bowled.pitch + bowled.canvas.getBoundingClientRect().top);
      }
      return { out: [...out], drift: Math.max(...fixed) - Math.min(...fixed), p: bowled.pitch };
    });
    assert.equal(gaps.out.length, 1, gaps.out.join(' '));
    assert.ok(gaps.drift < gaps.p, `see-through fixed box moved ${gaps.drift}px`);
  },
  {
    portable: true,
    html: '<div style="height:203px"></div><p id="a" style="margin:0;width:300px">AAAA</p><p id="b" style="margin:97.3px 0 0 400px">BBBB</p><div id="f" style="position:fixed;top:401.5px;left:400px">FFF</div><div style="height:2000px"></div>',
  },
);

await test(
  'scroll: a sticky row stays put inside its scroll box',
  async (page) => {
    const rows = await page.evaluate(async () => {
      const out = new Set();
      for (let y = 1; y < 24; y++) {
        s.scrollTop = y;
        await tick(2);
        out.add(lit(h.getBoundingClientRect(), 120).y0);
      }
      return [...out];
    });
    assert.equal(rows.length, 1, rows.join());
  },
  {
    html: '<div style="height:101.5px"></div><div id="s" style="height:96px;overflow:auto;width:300px"><div id="h" style="position:sticky;top:0;height:48px;--bowled-bg:#000">HEAD</div><div style="height:600px"></div></div>',
    options: { persistence: 0 },
  },
);

/** Top screen row of the light inside a horizontal band of a screenshot. */
const topRow = async (page, clip) => {
  const png = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext(
      '2d',
    );
    c.drawImage(img, 0, 0);
    const d = c.getImageData(0, 0, img.width, img.height).data;
    // low enough for the antialiased rim of a dot, far above unlit pixels
    for (let i = 0; i < d.length; i += 4) if (d[i] > 60) return Math.floor(i / 4 / img.width);
    return -1;
  }, png);
};

for (const renderer of ['webgl', '2d'])
  await test(
    `scroll: content follows every pixel, opaque pinned boxes hold still (${renderer})`,
    async (page) => {
      const moving = [],
        held = [];
      for (let y = 40; y < 50; y++) {
        await page.evaluate((y) => {
          scrollTo(0, y);
          return tick(3);
        }, y);
        moving.push(await topRow(page, { x: 0, y: 100, width: 300, height: 150 }));
        held.push(await topRow(page, { x: 0, y: 0, width: 300, height: 48 }));
      }
      assert.deepEqual(
        moving.map((v) => moving[0] - v),
        [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      );
      assert.equal(new Set(held).size, 1, held.join());
      assert.ok(held[0] >= 0);
    },
    {
      html: '<header style="position:sticky;top:0;height:48px;--bowled-bg:#000">HEAD</header><div style="height:120px"></div><p style="margin:0">BODY</p><div style="height:2000px"></div>',
      options: { renderer, glow: 0, persistence: 0 },
    },
  );

/** Presses a button with a real pointer and leaves it held, so that nothing else changes. */
const press = async (page, selector) => {
  const r = await page.locator(selector).boundingBox();
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await page.mouse.down();
};

await test(
  'ripple: the wave scrolls with its button',
  async (page) => {
    await press(page, '#b');
    const r = await page.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 150));
      const before = b.getBoundingClientRect();
      scrollTo(0, 120);
      await tick(3);
      const left = lit(before, 20).n,
        during = Array.from(bowled.surface.buf);
      await new Promise((r) => setTimeout(r, 600));
      await tick(3);
      return { left, changed: during.filter((v, i) => v !== bowled.surface.buf[i]).length };
    });
    assert.equal(r.left, 0, 'light where the button used to be');
    assert.ok(r.changed > 0, 'the wave must still be running on the moved button');
  },
  {
    html: '<button id="b" style="display:block;margin-top:200px;width:300px;height:80px">Go</button><div style="height:2000px"></div>',
    options: { persistence: 0, glow: 0 },
  },
);

await test(
  'ripple: an element can opt out',
  async (page) => {
    await page.evaluate(() => {
      window.waves = [];
      bowled.ripple = (_x, _y, el) => waves.push(el.id);
    });
    for (const id of ['#off', '#on']) {
      await press(page, id);
      await page.mouse.up();
    }
    assert.deepEqual(await page.evaluate(() => waves), ['on']);
  },
  { html: '<button id="off" data-bowled-ripple="off">Off</button><button id="on">On</button>' },
);

await test(
  'details: content is painted only while open',
  async (page) => {
    // measured while open: a closed details gives no reliable box
    await page.evaluate(async () => {
      d.open = true;
      await tick(4);
      const r = c.getBoundingClientRect();
      window.area = { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    });
    const painted = () =>
      page.evaluate(async () => {
        await tick(4);
        return lit(area, 120).n;
      });
    assert.ok((await painted()) > 20, 'open');
    await page.locator('summary').click();
    await page.mouse.move(700, 500);
    await page.waitForTimeout(300);
    assert.equal(await painted(), 0, 'closed');
    await page.locator('summary').click();
    await page.waitForTimeout(300);
    assert.ok((await painted()) > 20, 'reopened');
  },
  {
    html: '<details id="d"><summary>Open</summary>loose text<p id="c">Hidden content</p></details>',
    options: { persistence: 0, ripple: false },
  },
);

for (const dpr of [1, 1.25, 1.5, 2, 3])
  await test(
    `device pixels: integer pitch at ${dpr}x`,
    async (page) => {
      const r = await page.evaluate(() => ({
        per: bowled.canvas.width / bowled.surface.w,
        css: bowled.pitch * devicePixelRatio,
        pitch: bowled.pitch,
        tones: bowled.surface.tones,
        left: lit(a.getBoundingClientRect()),
      }));
      assert.equal(r.per, Math.round(r.per));
      assert.ok(Math.abs(r.per - r.css) < 1e-6);
      assert.ok(Math.abs(r.pitch - Math.max(2, Math.round(dpr)) / dpr) < 1e-6);
      assert.equal(r.tones, 16);
      assert.equal(r.left.x0, 0);
    },
    { html: P, context: { deviceScaleFactor: dpr } },
  );

await test(
  'accessibility: the a11y tree is the plain DOM',
  async (page) => {
    const snap = await page.locator('body').ariaSnapshot();
    for (const s of [
      'heading "Title" [level=1]',
      'button "Save"',
      'textbox "Name"',
      'checkbox "Ok" [checked]',
      'switch "Light"',
      'img "Star"',
      'img "Photo"',
      'slider "Vol"',
    ])
      assert.ok(snap.includes(s), `${s} missing in\n${snap}`);
    assert.ok(!snap.includes('canvas'));
  },
  {
    html: '<h1>Title</h1><button>Save</button><label>Name<input></label><label><input type=checkbox checked>Ok</label><label><input type=checkbox role=switch>Light</label><bowled-icon name=star label="Star"></bowled-icon><img alt="Photo" src="data:image/gif;base64,R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs="><input type=range aria-label=Vol>',
  },
);

await test(
  'forced colors: real text is shown instead of the canvas',
  async (page) => {
    const r = await page.evaluate(() => [
      getComputedStyle(bowled.canvas).display,
      getComputedStyle(a).webkitTextFillColor,
    ]);
    assert.equal(r[0], 'none');
    assert.notEqual(r[1], 'rgba(0, 0, 0, 0)');
  },
  { html: P, context: { forcedColors: 'active' } },
);

await test(
  'forced colors: checkbox state and keyboard focus are visible',
  async (page) => {
    const checkbox = page.getByRole('checkbox', { name: 'Flag' });
    await page.keyboard.press('Tab');
    assert.ok(await checkbox.evaluate((el) => el.matches(':focus-visible')));
    const unchecked = await checkbox.screenshot();
    await page.keyboard.press('Space');
    assert.ok(await checkbox.isChecked());
    assert.notDeepEqual(await checkbox.screenshot(), unchecked, 'checked state changes the rendered pixels');
    assert.notEqual(await checkbox.evaluate((el) => getComputedStyle(el).outlineStyle), 'none');
  },
  { html: '<label><input type="checkbox"> Flag</label>', context: { forcedColors: 'active' } },
);

await test(
  'print: real text is shown instead of the canvas',
  async (page) => {
    await page.emulateMedia({ media: 'print' });
    assert.deepEqual(
      await page.evaluate(() => [getComputedStyle(bowled.canvas).display, getComputedStyle(a).webkitTextFillColor]),
      ['none', 'rgb(0, 0, 0)'],
    );
  },
  { html: P },
);

await test(
  'reduced motion: animations hold still and effects are skipped',
  async (page) => {
    await page.waitForTimeout(500);
    const a = await page.evaluate(() => bowled.stats.frames);
    await page.waitForTimeout(800);
    assert.equal(await page.evaluate(() => bowled.stats.frames), a);
    assert.ok(await page.evaluate(() => lit(x.getBoundingClientRect()).n > 0 && lit(e.getBoundingClientRect()).n > 0));
    await page.evaluate(() => bowled.animate(e, 'iris'));
  },
  {
    html: '<bowled-anim id="x" program="plasma"></bowled-anim><p id="e" data-bowled-enter="ink">Hello</p>',
    context: { reducedMotion: 'reduce' },
  },
);

await test(
  'effects: enter reveals, animate() resolves, removed elements settle',
  async (page) => {
    const n = await page.evaluate(async () => {
      const p = document.createElement('p');
      p.textContent = 'Gradual entrance';
      p.dataset.bowledEnter = 'wipe';
      p.dataset.bowledDuration = '1500';
      document.body.append(p);
      const out = [];
      await tick(4);
      out.push(lit(p.getBoundingClientRect()).n);
      await new Promise((r) => setTimeout(r, 1900));
      out.push(lit(p.getBoundingClientRect()).n);
      await bowled.animate(p, 'iris', { duration: 120, reverse: true });
      const gone = bowled.animate(p, 'iris', { duration: 100 });
      p.remove();
      await gone;
      return out;
    });
    assert.ok(n[0] < n[1] * 0.5 && n[1] > 60, n.join());
  },
  { html: '' },
);

await test(
  'registries: what is registered later shows up without touching the page',
  async (page) => {
    const r = await page.evaluate(async () => {
      await tick(4);
      const n = () => [icon, anim, model].map((el) => lit(el.getBoundingClientRect()).n);
      const before = n();
      els.registerIcon('late', Array(8).fill('########'));
      els.registerProgram('late', (w, h) => (s) => {
        s.rect(0, 0, w, h, lib.WHITE);
      });
      els.registerSurface('late', (u, v) => [(u - 0.5) * 0.2, (v - 0.5) * 0.2, 0]);
      await new Promise((r) => setTimeout(r, 900));
      return { before, after: n() };
    });
    assert.equal(r.before[0], 0, JSON.stringify(r));
    assert.ok(r.after[0] >= 60 && r.after[1] >= 190, JSON.stringify(r));
    assert.ok(r.after[2] < r.before[2] / 2, JSON.stringify(r));
  },
  {
    html: '<bowled-icon id="icon" name="late"></bowled-icon><bowled-anim id="anim" program="late" cols="20" rows="10" paused></bowled-anim><bowled-model id="model" mesh="late" cols="40" rows="40" static></bowled-model>',
    options: { persistence: 0 },
  },
);

await test(
  'plugins: a pack shows up in effects, fields and elements, and leaves',
  async (page) => {
    const r = await page.evaluate(async () => {
      await tick(4);
      const n = () => [icon, anim].map((el) => lit(el.getBoundingClientRect()).n);
      const pack = plug.definePlugin({
        name: 'retro',
        effects: { never: () => 2 },
        fields: { flood: plug.perPixel(() => 1) },
        icons: { block: Array(8).fill('########') },
      });
      const remove = lib.use(pack);
      await new Promise((r) => setTimeout(r, 900));
      const installed = n();
      // late enough that the fallback effect would have lit most of the text
      bowled.animate(a, 'never', { duration: 900 });
      await new Promise((r) => setTimeout(r, 600));
      const hidden = lit(a.getBoundingClientRect()).n;
      remove();
      await new Promise((r) => setTimeout(r, 900));
      return { installed, hidden, removed: n() };
    });
    assert.ok(r.installed[0] >= 60 && r.installed[1] >= 190, JSON.stringify(r));
    assert.equal(r.hidden, 0, JSON.stringify(r));
    assert.equal(r.removed[0], 0, JSON.stringify(r));
  },
  {
    html: '<p id="a">Hello</p><bowled-icon id="icon" name="block"></bowled-icon><bowled-anim id="anim" program="flood" cols="20" rows="10" paused></bowled-anim>',
    options: { persistence: 0 },
  },
);

await test(
  'plugins: createBowled installs them before the boot, destroy keeps them',
  async (page) => {
    const r = await page.evaluate(() => {
      bowled.destroy();
      lib.createBowled({ boot: false, plugins: undefined }).destroy();
      let asked = 0;
      const spiral = () => (asked++, 0);
      const display = lib.createBowled({
        boot: 'spiral',
        plugins: [plug.definePlugin({ name: 'boot', effects: { spiral } })],
      });
      return display.ready
        .then(() => tick(4))
        .then(() => {
          display.destroy();
          return { asked: asked > 0, kept: lib.effects.spiral === spiral };
        });
    });
    assert.deepEqual(r, { asked: true, kept: true });
  },
  { html: P },
);

await test(
  'controls: a selector takes over an element, hides its children and leaves',
  async (page) => {
    const r = await page.evaluate(async () => {
      await tick(4);
      const n = (el) => lit(el.getBoundingClientRect(), 200).n;
      const before = [n(box), n(check)];
      const full = {
        replaces: true,
        paint:
          (el, { g }) =>
          (s) =>
            s.rect(g.x, g.y, g.w, 2, lib.WHITE),
      };
      const remove = lib.use(
        plug.definePlugin({
          name: 'controls',
          controls: {
            box: plug.defineControl({ ...full, match: '.mine' }),
            check: plug.defineControl({ ...full, match: 'input[type=checkbox]' }),
          },
        }),
      );
      await tick(6);
      const installed = [n(box), n(check)];
      remove();
      await tick(6);
      return { p: bowled.pitch, before, installed, removed: [n(box), n(check)] };
    });
    // two rows of the box's width and nothing else: the text inside is not drawn
    assert.deepEqual(r.installed, [Math.round(160 / r.p) * 2, 18], JSON.stringify(r));
    assert.deepEqual(r.removed, r.before, JSON.stringify(r));
    assert.ok(r.before[0] > 80, JSON.stringify(r));
  },
  {
    html: '<div id="box" class="mine bowled-bright" style="width:160px;height:80px">Hello Hello Hello<br>Hello Hello Hello</div><input id="check" type="checkbox" checked>',
    options: { persistence: 0 },
  },
);

await test(
  'controls: a selector that does not parse fails at installation',
  async (page) => {
    const r = await page.evaluate(() => {
      let message = '';
      try {
        lib.use(
          plug.definePlugin({
            name: 'bad',
            effects: { 'from-bad': () => 0 },
            controls: { bad: { match: 'input[', paint: () => null } },
          }),
        );
      } catch (e) {
        message = e.name;
      }
      return { message, left: !!lib.effects['from-bad'] };
    });
    assert.deepEqual(r, { message: 'SyntaxError', left: false });
  },
  { html: P },
);

await test(
  'effects: a delayed animate() runs its whole length',
  async (page) => {
    const r = await page.evaluate(async () => {
      const t0 = performance.now();
      let settled = 0;
      bowled.animate(a, () => 0.9, { delay: 600, duration: 400 }).then(() => (settled = performance.now() - t0));
      await new Promise((r) => setTimeout(r, 750));
      const early = { settled, lit: lit(a.getBoundingClientRect()).n };
      await new Promise((r) => setTimeout(r, 700));
      return { early, settled };
    });
    // still held back by the effect at 750 ms, over only after delay + duration
    assert.deepEqual(r.early, { settled: 0, lit: 0 }, JSON.stringify(r));
    assert.ok(r.settled >= 950, JSON.stringify(r));
  },
  { html: P, options: { persistence: 0 } },
);

await test(
  'transitions: the element slides in over a still background and ends in place',
  async (page) => {
    const r = await page.evaluate(async () => {
      await tick(4);
      const box = () => lit(panel.getBoundingClientRect(), 200),
        field = () => lit(panel.getBoundingClientRect(), 20).n;
      const rest = box(),
        floor = field();
      const done = bowled.animate(a, 'slide-left', { duration: 1200 });
      await new Promise((r) => setTimeout(r, 450));
      const early = box(),
        still = field();
      await done;
      await tick(4);
      const end = box();
      await bowled.animate(a, 'zoom', { reverse: true, duration: 200 });
      return { rest, early, end, floor, still };
    });
    assert.ok(r.rest.n > 20 && r.early.n > 0 && r.early.x0 > r.rest.x0 + 8, JSON.stringify(r));
    assert.deepEqual(r.end, r.rest);
    assert.ok(r.still >= r.floor - r.rest.n, 'the panel behind stays lit: ' + JSON.stringify(r));
  },
  {
    html: '<div id="panel" style="--bowled-bg:#404040;width:320px;height:80px"><p id="a" class="bowled-bright" style="margin:0;width:320px">Slide</p></div>',
    options: { persistence: 0 },
  },
);

await test(
  'transitions: scrolling into view does not change the element it is given',
  async (page) => {
    const r = await page.evaluate(async () => {
      const seen = [];
      lib.registerTransition('probe', {
        duration: 600,
        prepare: (i) => (
          seen.push({ h: i.h, box: [i.box.y, i.box.h], centre: i.y + i.oy }),
          (out, from, to) => out.set(to)
        ),
      });
      // added only now, so that the transition is registered before the element is first seen
      below.dataset.bowledEnter = 'probe';
      await tick(3);
      for (let k = 0; k < 20; k++) {
        scrollBy(0, 8);
        await tick(1);
      }
      return {
        shown: new Set(seen.map((s) => s.h)).size,
        boxes: [...new Set(seen.map((s) => s.box.join()))],
        centres: [...new Set(seen.map((s) => s.centre))],
      };
    });
    assert.ok(r.shown > 3, JSON.stringify(r));
    assert.deepEqual([r.boxes.length, r.centres.length], [1, 1], JSON.stringify(r));
  },
  {
    html: '<div style="height:610px"></div><div id="below" style="height:200px;--bowled-bg:#fff">x</div><div style="height:2000px"></div>',
    options: { persistence: 0 },
  },
);

await test(
  'transitions: a plugin one works from the attribute, with its own duration',
  async (page) => {
    const r = await page.evaluate(async () => {
      await tick(4);
      let last = 0,
        prepared = 0;
      const remove = lib.use(
        plug.definePlugin({
          name: 'moves',
          transitions: {
            flash: plug.defineTransition({
              duration: 1500,
              prepare: () => (
                prepared++,
                (out, from, to, p) => {
                  last = p;
                  out.fill(255);
                }
              ),
            }),
          },
        }),
      );
      const p = document.createElement('p');
      p.dataset.bowledEnter = 'flash';
      p.textContent = 'Hello';
      p.style.width = '160px';
      document.body.append(p);
      await new Promise((r) => setTimeout(r, 900));
      const midway = { p: last, lit: lit(p.getBoundingClientRect(), 200).n };
      await new Promise((r) => setTimeout(r, 1000));
      remove();
      return { midway, after: lit(p.getBoundingClientRect(), 200).n, prepared };
    });
    // past the default 700 ms and still running
    assert.ok(r.midway.p > 0.4 && r.midway.p < 0.8 && r.midway.lit > 300, JSON.stringify(r));
    assert.ok(r.after < 100 && r.prepared === 1, JSON.stringify(r));
  },
  { html: P, options: { persistence: 0 } },
);

await test(
  'hover: the light stays inside the button, follows, and rests',
  async (page) => {
    const at = (x, y) =>
      page.evaluate(
        ([x, y]) => bowled.surface.buf[Math.floor(y / bowled.pitch) * bowled.surface.w + Math.floor(x / bowled.pitch)],
        [x, y],
      );
    const r = await page.locator('#b').boundingBox();
    await page.mouse.move(r.x + 60, r.y + 60);
    await page.waitForTimeout(500);
    const [l1, r1, out] = [
      await at(r.x + 60, r.y + 40),
      await at(r.x + r.width - 40, r.y + 40),
      await at(r.x - 8, r.y + 40),
    ];
    assert.ok(l1 > r1 + 20 && out === 0, `${l1} ${r1} ${out}`);
    await page.mouse.move(r.x + r.width - 40, r.y + 60);
    await page.waitForTimeout(300);
    assert.ok((await at(r.x + r.width - 40, r.y + 40)) > (await at(r.x + 60, r.y + 40)) + 20);
    const f = await page.evaluate(() => bowled.stats.frames);
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => bowled.stats.frames), f, 'idle under a still pointer');
  },
  {
    html: '<button id="b" style="margin:40px;width:480px;height:120px"></button>',
    options: { persistence: 0, glow: 0, tones: 256 },
  },
);

await test(
  'ripple: the crest bends the pixels under it',
  async (page) => {
    const moved = await page.evaluate(async () => {
      const s = bowled.surface,
        before = s.buf.slice();
      b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 200, clientY: 100 }));
      await new Promise((r) => setTimeout(r, 160));
      // dark dots where there was light: light added on top could not do that
      return s.buf.filter((v, i) => before[i] > 200 && v < 60).length;
    });
    assert.ok(moved > 5, `${moved}`);
  },
  {
    html: `<div id="b" data-bowled-ripple style="width:400px;height:200px"><div style="display:grid;grid-template-columns:repeat(25,8px 8px)">${'<i style="height:200px;--bowled-bg:#fff"></i><i></i>'.repeat(25)}</div></div>`,
    options: { persistence: 0 },
  },
);

await test(
  'anim: simulations answer to a real pointer',
  async (page) => {
    const r = await page.locator('#x').boundingBox();
    const right = () =>
      page.evaluate(() => {
        const q = x.getBoundingClientRect();
        return lit(
          { left: q.left + q.width * 0.35, right: q.left + q.width * 0.65, top: q.top, bottom: q.top + q.height * 0.4 },
          90,
        ).n;
      });
    const before = await right();
    await page.mouse.move(r.x + r.width * 0.4, r.y + 20);
    await page.mouse.down();
    for (let i = 0; i <= 10; i++) {
      await page.mouse.move(r.x + r.width * (0.4 + i * 0.02), r.y + 30);
      await page.waitForTimeout(30);
    }
    const after = await right();
    await page.mouse.up();
    assert.ok(after > before + 25, `${before} → ${after}`);
  },
  {
    html: '<bowled-anim id="x" class="bowled-bright" program="fluid" cols="100" rows="60"></bowled-anim>',
    options: { persistence: 0 },
  },
);

const MODEL =
  '<bowled-model id="m" class="bowled-bright" mesh="sphere" cols="100" rows="100" label="Sphere"></bowled-model>';

await test(
  'model: the grabbed point stays under the pointer, a throw keeps turning, then rests',
  async (page) => {
    const r = await page.locator('#m').boundingBox(),
      cx = r.x + r.width / 2,
      cy = r.y + r.height / 2;
    const under = (x, y) =>
      page.evaluate(
        ([x, y]) => {
          const q = m.getBoundingClientRect();
          return m.own(m.hit((x - q.left) / bowled.pitch, (y - q.top) / bowled.pitch));
        },
        [x, y],
      );
    await page.waitForTimeout(900);
    const dx0 = r.width * 0.15,
      dy0 = r.height * 0.1;
    await page.mouse.move(cx - dx0, cy - dy0);
    await page.mouse.down();
    await page.waitForTimeout(60);
    const a = await under(cx - dx0, cy - dy0);
    for (let i = 1; i <= 6; i++) {
      await page.mouse.move(cx - dx0 + i * r.width * 0.05, cy - dy0 + i * r.height * 0.03);
      await page.waitForTimeout(34);
      const b = await under(cx - dx0 + i * r.width * 0.05, cy - dy0 + i * r.height * 0.03);
      assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.02, `slipped at step ${i}`);
    }
    // one more move: 70 ms without one counts as putting the model down, and the checks above can take that long
    await page.mouse.move(cx - dx0 + r.width * 0.35, cy - dy0 + r.height * 0.21);
    await page.mouse.up();
    const t0 = await page.evaluate(() => m.turn);
    await page.waitForTimeout(150);
    const t1 = await page.evaluate(() => m.turn);
    assert.ok(Math.hypot(...t0.map((v, i) => v - t1[i])) > 0.01, 'inertia');
    await page.mouse.move(5, 590);
    await page.waitForTimeout(6000);
    const f = await page.evaluate(() => bowled.stats.frames);
    await page.waitForTimeout(600);
    assert.equal(await page.evaluate(() => bowled.stats.frames), f, 'idle at rest');
  },
  { html: MODEL },
);

await test(
  'model: put down without throwing, it stays where it is',
  async (page) => {
    const r = await page.locator('#m').boundingBox();
    await page.mouse.move(r.x + r.width * 0.45, r.y + r.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(r.x + r.width * 0.6, r.y + r.height * 0.5, { steps: 4 });
    await page.waitForTimeout(150);
    await page.mouse.up();
    const a = await page.evaluate(() => m.turn);
    await page.waitForTimeout(300);
    assert.deepEqual(await page.evaluate(() => m.turn), a);
  },
  { html: MODEL },
);

await test(
  'model: tap, keyboard, zoom, morph and geometry',
  async (page) => {
    await page.evaluate(() => {
      window.picks = [];
      m.addEventListener('bowled:pick', (e) => picks.push(e.detail.point));
    });
    const r = await page.locator('#m').boundingBox();
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
    assert.equal(await page.evaluate(() => picks.length), 1);
    assert.ok(Math.abs((await page.evaluate(() => Math.hypot(...picks[0]))) - 1) < 0.02, 'on the surface');
    await page.mouse.click(r.x + 6, r.y + 6);
    assert.equal(await page.evaluate(() => picks.length), 1, 'a miss is not a pick');
    await page.locator('#m').focus();
    const a = await page.evaluate(() => m.turn);
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(250);
    assert.ok((await page.evaluate(() => m.turn[1])) > a[1], 'the front moves right');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => picks.length), 2);
    const n = () => page.evaluate(() => lit(m.getBoundingClientRect(), 8).n);
    await page.keyboard.press('Home');
    await page.waitForTimeout(2200);
    const small = await n();
    await page.keyboard.press('+');
    await page.waitForTimeout(700);
    assert.ok((await n()) > small * 1.1, 'zoom');
    await page.keyboard.press('Home');
    await page.evaluate(() => m.setAttribute('mesh', 'cube'));
    await page.waitForTimeout(1500);
    assert.notEqual(await n(), small);
    await page.evaluate(() => {
      m.geometry = els.voxels(['#.#', '###'], 1);
    });
    await page.waitForTimeout(1300);
    assert.ok((await n()) > 100);
    const snap = await page.locator('body').ariaSnapshot();
    assert.ok(snap.includes('application "Sphere"'), snap);
  },
  { html: MODEL },
);

await test(
  'model: a zoomed object leaves its box and its clipping ancestors, up to max-zoom',
  async (page) => {
    const beyond = () =>
      page.evaluate(() => {
        const q = m.getBoundingClientRect();
        return lit({ left: q.right + 2, right: q.right + 60, top: q.top, bottom: q.bottom }).n;
      });
    await page.waitForTimeout(900);
    await page.evaluate(() => (m.zoom = 3));
    await page.waitForTimeout(900);
    assert.ok((await beyond()) > 500, 'leaves its box');
    await page.evaluate(() => m.zoomBy(100));
    await page.waitForTimeout(900);
    // the far side is in shadow: any light at all is the object
    const corner = await page.evaluate(() => lit({ left: 500, right: 560, top: 300, bottom: 360 }, 1).n);
    assert.ok(corner > 500, 'reaches across the display');
    await page.evaluate(() => (m.zoom = 1));
    await page.waitForTimeout(900);
    assert.equal(await beyond(), 0, 'back in its box');
    const below = await page.evaluate(() => lit({ left: 0, right: 100, top: 102, bottom: 200 }, 1).n);
    assert.equal(below, 0, 'clipped by its ancestor at rest');
    await page.evaluate(() => {
      m.maxZoom = 2;
      m.zoomBy(100);
    });
    await page.waitForTimeout(900);
    assert.equal(await page.evaluate(() => m.scale), 2, 'capped');
  },
  {
    html: `<div style="overflow:hidden;width:100px;height:100px">${MODEL.replace('label', 'static label')}</div>`,
  },
);

await test(
  'model: reduced motion still turns by hand, without inertia',
  async (page) => {
    const r = await page.locator('#m').boundingBox(),
      a = await page.evaluate(() => m.turn);
    await page.mouse.move(r.x + r.width * 0.45, r.y + r.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(r.x + r.width * 0.65, r.y + r.height * 0.5, { steps: 4 });
    await page.mouse.up();
    await page.evaluate(() => tick(3));
    const b = await page.evaluate(() => m.turn);
    assert.notDeepEqual(a, b);
    await page.waitForTimeout(300);
    assert.deepEqual(await page.evaluate(() => m.turn), b);
  },
  { html: MODEL.replace('label', 'spin="1" label'), context: { reducedMotion: 'reduce' } },
);

await test(
  'clip: scroll containers clip and follow their content',
  async (page) => {
    const r = await page.evaluate(async () => {
      const q = s.getBoundingClientRect();
      const below = lit({ left: q.left, right: q.right, top: q.bottom, bottom: q.bottom + 200 }).n;
      const one = lit(q);
      s.scrollTop = 48;
      await tick(3);
      return { below, one: one.n, two: lit(q).n };
    });
    assert.equal(r.below, 0);
    assert.notEqual(r.one, r.two);
  },
  { html: '<div id="s" style="height:96px;overflow:auto;width:300px">WWWW<br>i<br>WW<br>iii<br>W<br>WWW</div>' },
);

await test(
  'panel: an element root stays on the document lattice',
  async (page) => {
    const r = await page.evaluate(() => {
      const c = bowled.canvas.getBoundingClientRect();
      return {
        x: ((c.left + scrollX) / bowled.pitch) % 1,
        y: ((c.top + scrollY) / bowled.pitch) % 1,
        n: bowled.surface.buf.some((v) => v & 0xff),
      };
    });
    assert.ok(Math.abs(r.x) < 0.02 && Math.abs(r.y) < 0.02, JSON.stringify(r));
    assert.ok(r.n);
  },
  {
    html: '<div style="height:33.5px"></div><div id="box" style="margin-left:17px;width:512px;height:256px">Panel</div>',
    options: { root: '#box' },
  },
);

await test(
  'media: cross-origin image without CORS falls back to a CSS pixel mask',
  async (page) => {
    await page.waitForTimeout(800);
    const r = await page.evaluate(() =>
      ['x', 'ok'].map((id) => [
        document.getElementById(id).dataset.bowledTainted,
        getComputedStyle(document.getElementById(id)).maskImage,
      ]),
    );
    assert.equal(r[0][0], '');
    assert.match(r[0][1], /conic-gradient/);
    assert.equal(r[1][0], undefined, 'a tainted image must not break the next one');
  },
  {
    html: `<img id="x" style="width:160px;height:80px" alt="" src="${foreign}"><img id="ok" style="width:160px;height:80px" alt="" src="data:image/gif;base64,R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs=">`,
  },
);

await test(
  'media: img, dithering, inline svg, broken images',
  async (page) => {
    await page.waitForTimeout(1200);
    const r = await page.evaluate(() =>
      ['g', 'v', 'k'].map((id) => lit(document.getElementById(id).getBoundingClientRect()).n),
    );
    assert.ok(
      r.every((n) => n > 50),
      r.join(),
    );
  },
  {
    html: `<img id="g" style="width:160px;height:80px" alt="" data-bowled-dither="floyd" src="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#f80"/></svg>')}">
  <svg id="v" width="160" height="80" viewBox="0 0 40 20"><circle cx="20" cy="10" r="9" fill="currentColor"/></svg><img id="k" style="width:240px;height:80px" alt="Broken image" src="data:image/png;base64,AAAA">`,
  },
);

await test(
  'webgl: context loss is survived',
  async (page) => {
    const ok = await page.evaluate(async () => {
      const gl = bowled.canvas.getContext('webgl2'),
        ext = gl.getExtension('WEBGL_lose_context');
      ext.loseContext();
      await new Promise((r) => setTimeout(r, 100));
      ext.restoreContext();
      await new Promise((r) => setTimeout(r, 300));
      bowled.sync();
      await tick(3);
      return !gl.isContextLost() && gl.getError() === 0;
    });
    assert.ok(ok);
  },
  { html: P, options: { renderer: 'webgl' } },
);

await test(
  'ergonomics: painter PaintInfo, reflected properties, style dedupe, dispose',
  async (page) => {
    const r = await page.evaluate(async () => {
      const off = bowled.painter('#box', (s, { w, h, ink }) => {
        s.rect(0, 0, w, h, ink);
      });
      await tick(3);
      const painted = lit(box.getBoundingClientRect()).n;
      off();
      await tick(3);
      const cleared = lit(box.getBoundingClientRect()).n;

      anim.program = 'water';
      anim.speed = 2;
      anim.paused = true;
      const reflected = [anim.getAttribute('program'), anim.getAttribute('speed'), anim.hasAttribute('paused')];

      const sheetsBefore = document.adoptedStyleSheets.length;
      lib.injectStyles();
      const sheetsAfter = document.adoptedStyleSheets.length;

      bowled[Symbol.dispose]();
      return {
        painted,
        cleared,
        reflected,
        sheets: sheetsAfter === sheetsBefore,
        gone: document.querySelectorAll('canvas').length === 0,
      };
    });
    assert.ok(r.painted > 100 && r.cleared === 0, JSON.stringify(r));
    assert.deepEqual(r.reflected, ['water', '2', true]);
    assert.deepEqual([r.sheets, r.gone], [true, true]);
  },
  { html: '<div id="box" style="width:80px;height:40px"></div><bowled-anim id="anim" program="plasma"></bowled-anim>' },
);

await test('ui factories: single-child containers, common props, select, sprite', async (page) => {
  const r = await page.evaluate(async () => {
    const { ui } = els;
    let clicked = 0,
      selected = '';
    const p = ui.panel(
      ui.heading(6, 'Title', {
        duration: 400,
        ignore: true,
        ripple: true,
        bright: true,
        dim: true,
        onClick: () => clicked++,
      }),
    );
    p.querySelector('h6').click();
    const sel = ui.select(
      ['a', { value: 'b', label: 'Bee', selected: true }, { value: 'c', label: 'See', disabled: true }],
      {
        multiple: true,
        onChange: (v) => {
          selected = v;
        },
      },
    );
    sel.value = 'a';
    sel.dispatchEvent(new Event('change'));
    const sp = ui.sprite([['####', '#..#', '####']], { scale: 2, fps: 4, paused: true, label: 'box' });
    const an = ui.anim('plasma', { speed: 2, paused: true });
    const mo = ui.model('knot', { static: true });
    const wrap = ui.stack(ui.row(p));
    document.body.append(wrap, sel, sp, an, mo);
    await tick(3);
    const h6 = p.querySelector('h6');
    return {
      clicked,
      selected,
      h6: [
        h6.dataset.bowledDuration,
        h6.hasAttribute('data-bowled-ignore'),
        h6.hasAttribute('data-bowled-ripple'),
        h6.classList.contains('bowled-bright'),
        h6.classList.contains('bowled-dim'),
      ],
      sel: [sel.multiple, sel.options[1].defaultSelected, sel.options[2].disabled],
      sp: [sp.scale, sp.fps, sp.paused, lit(sp.getBoundingClientRect()).n > 0],
      an: [an.speed, an.paused],
      mo: mo.static,
    };
  });
  assert.equal(r.clicked, 1);
  assert.equal(r.selected, 'a');
  assert.deepEqual(r.h6, ['400', true, true, true, true]);
  assert.deepEqual(r.sel, [true, true, true]);
  assert.deepEqual(r.sp, [2, 4, true, true]);
  assert.deepEqual(r.an, [2, true]);
  assert.equal(r.mo, true);
});

await test(
  'renderer: unavailable WebGL leaves the panel native and auto falls back to Canvas 2D',
  async (page) => {
    const panel = page.locator('#panel');
    const button = panel.getByRole('button');
    const nativeText = await button.evaluate((el) => getComputedStyle(el).webkitTextFillColor);
    await page.evaluate(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
        return kind === 'webgl2' ? null : getContext.call(this, kind, ...args);
      };
    });
    await assert.rejects(
      panel.evaluate((el) => lib.createBowled(el, { renderer: 'webgl' })),
      /WebGL2 unavailable/,
    );
    assert.equal(await panel.evaluate((el) => el.classList.contains('bowled-on')), false);
    assert.equal(await panel.locator('canvas').count(), 0);
    assert.equal(await button.evaluate((el) => getComputedStyle(el).webkitTextFillColor), nativeText);
    const fallback = await panel.evaluate(async (el) => {
      const display = lib.createBowled(el, { renderer: 'auto', boot: false });
      await display.ready;
      await tick();
      const result = [display.rendererKind, display.surface.buf.some((pixel) => (pixel & 255) > 0)];
      display.destroy();
      return result;
    });
    assert.deepEqual(fallback, ['2d', true]);
    await assert.rejects(
      panel.evaluate((el) => {
        HTMLCanvasElement.prototype.getContext = () => null;
        lib.createBowled(el, { renderer: 'auto', boot: false });
      }),
      /Canvas 2D unavailable/,
    );
    assert.equal(await panel.locator('canvas').count(), 0);
    assert.equal(await button.evaluate((el) => getComputedStyle(el).webkitTextFillColor), nativeText);
  },
  {
    html: '<section id="main"></section><section id="panel" style="width:200px;height:80px"><button>Go</button></section>',
    options: { root: '#main', renderer: '2d' },
    portable: true,
  },
);

await test(
  'configure: creation options are rejected before applying runtime changes',
  async (page) => {
    const start = await page.evaluate(() => bowled.pitch);
    for (const key of ['renderer', 'styles', 'boot', 'bootDuration']) {
      await assert.rejects(
        page.evaluate((key) => bowled.configure({ pitch: 4, [key]: undefined }), key),
        new RegExp(`"${key}" can only be set when creating a display`),
      );
    }
    assert.equal(await page.evaluate(() => bowled.pitch), start);
    await page.evaluate(() => bowled.configure({ pitch: 4 }));
    assert.equal(await page.evaluate(() => bowled.pitch), 4);
  },
  { html: P, options: { renderer: '2d' }, portable: true },
);

await test(
  'renderer: failure during first resize restores the panel',
  async (page) => {
    const result = await page.evaluate(async () => {
      const panel = document.querySelector('#panel');
      const width = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width');
      Object.defineProperty(HTMLCanvasElement.prototype, 'width', {
        ...width,
        set(value) {
          if (this.parentElement === panel) throw new Error('test resize failure');
          width.set.call(this, value);
        },
      });
      let error;
      try {
        lib.createBowled(panel, { renderer: '2d', pitch: 3, boot: false });
      } catch (caught) {
        error = caught.message;
      } finally {
        Object.defineProperty(HTMLCanvasElement.prototype, 'width', width);
      }
      await tick();
      return [
        error,
        panel.classList.contains('bowled-on'),
        panel.querySelectorAll('canvas').length,
        panel.style.getPropertyValue('--bowled-px'),
      ];
    });
    assert.deepEqual(result, ['test resize failure', false, 0, '7px']);
  },
  {
    html: '<section id="main"></section><section id="panel" style="--bowled-px:7px"><button>Go</button></section>',
    options: { root: '#main', renderer: '2d' },
    portable: true,
  },
);

await test(
  'destroy: restores the panel pitch and stops pending frames',
  async (page) => {
    const result = await page.evaluate(async () => {
      const panel = document.querySelector('#panel');
      const display = lib.createBowled(panel, { renderer: '2d', pitch: 3, boot: false });
      const applied = panel.style.getPropertyValue('--bowled-px');
      display.destroy();
      display.destroy();
      await display.ready;
      display.configure({ pitch: 5 });
      display.repaint();
      await tick();
      return [
        applied,
        panel.style.getPropertyValue('--bowled-px'),
        panel.style.getPropertyPriority('--bowled-px'),
        panel.querySelectorAll('canvas').length,
        display.stats.frames,
      ];
    });
    assert.deepEqual(result, ['3px', '7px', 'important', 0, 0]);
  },
  {
    html: '<section id="main"></section><section id="panel" style="--bowled-px:7px!important"><button>Go</button></section>',
    options: { root: '#main', renderer: '2d' },
    portable: true,
  },
);

await test(
  'destroy: leaves the page as it was',
  async (page) => {
    assert.deepEqual(
      await page.evaluate(() => {
        bowled.destroy();
        return [
          document.querySelectorAll('canvas').length,
          document.body.className,
          getComputedStyle(a).webkitTextFillColor === 'rgba(0, 0, 0, 0)',
          document.documentElement.style.getPropertyValue('--bowled-px'),
        ];
      }),
      [0, '', false, ''],
    );
  },
  { html: P },
);

await test(
  'performance: 5 000 elements',
  async (page) => {
    const r = await page.evaluate(async () => {
      const runs = [];
      for (let i = 0; i < 20; i++) {
        const frames = bowled.stats.frames;
        scrollTo(0, 3000 + i * 37);
        await tick(2);
        if (bowled.stats.frames === frames) throw new Error(`Scroll sample ${i + 1} did not render a frame`);
        runs.push([bowled.stats.build, bowled.stats.paint + bowled.stats.present]);
      }
      const med = (k) => runs.map((r) => r[k]).sort((a, b) => a - b)[10];
      return { build: med(0), draw: med(1), items: bowled.stats.items, n: document.querySelectorAll('*').length };
    });
    console.log(
      `  ${r.n} elements, 1920×1080: scroll rebuild ${r.build.toFixed(1)} ms, paint + present ${r.draw.toFixed(1)} ms`,
    );
    assert.ok(r.build < 30, `Scroll rebuild median ${r.build.toFixed(1)} ms exceeded the 30 ms budget`);
    assert.ok(r.draw < 10, `Paint and present median ${r.draw.toFixed(1)} ms exceeded the 10 ms budget`);
  },
  {
    context: { viewport: { width: 1920, height: 1080 } },
    html: Array.from(
      { length: 1000 },
      (_, i) =>
        `<div class="bowled-row"><h3>Row ${i}</h3><p>Text with <a href="#">a link</a></p><button>Ok</button></div>`,
    ).join(''),
  },
);

await browser.close();
server.close();
other.close();
if (executed === 0) console.error(`No tests matched "${only}"`);
else console.log(failed ? `\n${failed} of ${executed} failed` : `\nAll ${executed} passed`);
process.exit(failed || executed === 0 ? 1 : 0);
