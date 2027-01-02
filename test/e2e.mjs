/** End-to-end suite in Chromium, with portable smoke tests in Firefox and WebKit. */
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium, firefox, webkit } from 'playwright-core';

const engine = process.env.BOWLED_ENGINE ?? 'chromium';
const bundle = (
  await build({
    stdin: {
      contents: ['index', 'input/index', 'interact/index', 'scroll/index', 'ui/index', 'ui/font']
        .map((entry) => `export * from './${entry}.ts';`)
        .join('\n'),
      resolveDir: fileURLToPath(new URL('../src', import.meta.url)),
    },
    bundle: true,
    format: 'iife',
    globalName: 'lib',
    target: 'es2022',
    write: false,
  })
).outputFiles[0].text;
const browser = await (engine === 'chromium'
  ? chromium.launch({ channel: process.env.BOWLED_BROWSER ?? 'chrome' })
  : { firefox, webkit }[engine].launch());
const server = http
  .createServer((_q, r) => {
    r.setHeader('content-type', 'text/html');
    r.end(
      '<!doctype html><meta charset="utf-8"><body style="margin:0"><div id="panel" style="width:400px;height:300px">',
    );
  })
  .listen(0);

let failed = 0;
async function test(name, fn, { dpr = 1, expectedConsole } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 600 }, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.stack));
  page.on('console', (m) => m.type() === 'error' && m.text() !== expectedConsole && errors.push(m.text()));
  try {
    await page.goto(`http://localhost:${server.address().port}/`);
    await page.addScriptTag({ content: bundle });
    await page.evaluate(() => {
      window.tick = (n = 3) =>
        new Promise((r) => {
          const f = () => (n-- ? requestAnimationFrame(f) : r());
          f();
        });
      /** Light of the screen pixel at the middle of an OLED pixel. */
      window.seen = (oled, x, y) => {
        const out = oled.capture(),
          p = oled.pitch * devicePixelRatio;
        return out.getContext('2d').getImageData((x + 0.5) * p, (y + 0.5) * p, 1, 1).data[0];
      };
    });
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

await test('a capture is as large as the screen, or one image pixel per OLED pixel', async (page) => {
  const r = await page.evaluate(() => {
    const oled = lib.createBowled('#panel', { width: 10, height: 5, pitch: 3 });
    return [oled.capture(), oled.capture({ scaled: false })].map((c) => [c.width, c.height]);
  });
  const [screen, native] = r;
  assert.deepEqual(native, [10, 5]);
  assert.ok(screen[0] > 10 && screen[0] === 2 * screen[1], `${screen}`);
});

await test('only display() changes what is on screen', async (page) => {
  const r = await page.evaluate(async () => {
    const oled = lib.createBowled('#panel', { pitch: 4 });
    await tick();
    oled.fillRect(0, 0, 10, 10);
    const before = seen(oled, 5, 5);
    oled.display();
    oled.clearDisplay();
    await tick();
    return { before, after: seen(oled, 5, 5), size: [oled.width, oled.height] };
  });
  assert.ok(r.before < 40, `before ${r.before}`);
  assert.ok(r.after > 200, `after ${r.after}`);
  assert.deepEqual(r.size, [100, 75]);
});

await test(
  'a fixed resolution is scaled by whole device pixels and centred',
  async (page) => {
    const r = await page.evaluate(() => {
      const oled = lib.createBowled('#panel', { width: 128, height: 64 });
      const c = oled.canvas.getBoundingClientRect();
      return { size: [oled.width, oled.height], pitch: oled.pitch, x: c.x, y: c.y, w: c.width };
    });
    assert.deepEqual(r, { size: [128, 64], pitch: 3, x: 8, y: 54, w: 384 });
  },
  { dpr: 2 },
);

await test('a fixed resolution honours a pitch inherited from a getter', async (page) => {
  const r = await page.evaluate(() => {
    class Options {
      width = 100;
      height = 50;
      get pitch() {
        return 3;
      }
    }
    const oled = lib.createBowled('#panel', new Options());
    return [oled.pitch, getComputedStyle(oled.canvas).position];
  });
  assert.deepEqual(r, [3, 'static']);
});

await test('a pitch from a getter is read again when the container changes size', async (page) => {
  const r = await page.evaluate(async () => {
    const panel = document.querySelector('#panel'),
      oled = lib.createBowled(panel, {
        get pitch() {
          return panel.clientWidth <= 200 ? 2 : 4;
        },
      }),
      before = [oled.pitch, oled.width];
    panel.style.width = '200px';
    await tick(5);
    return [before, [oled.pitch, oled.width]];
  });
  assert.deepEqual(r, [
    [4, 100],
    [2, 100],
  ]);
});

await test('without a container the panel fills the page, and only adds a canvas', async (page) => {
  const r = await page.evaluate(() => {
    const oled = lib.createBowled();
    const c = oled.canvas.getBoundingClientRect();
    return {
      size: [oled.width, oled.height],
      box: [c.x, c.y, c.width, c.height],
      last: document.body.lastChild === oled.canvas,
    };
  });
  assert.deepEqual(r, { size: [200, 150], box: [0, 0, 800, 600], last: true });
});

await test('resizing keeps the picture and asks for a new one', async (page) => {
  const r = await page.evaluate(async () => {
    const oled = lib.createBowled('#panel', { pitch: 4 }),
      sizes = [];
    oled.on('resize', (s) => sizes.push([s.width, s.height]));
    oled.fillRect(0, 0, 10, 10).display();
    await tick();
    document.querySelector('#panel').style.width = '200px';
    await tick(5);
    return { sizes, drawn: oled.getPixel(5, 5), shown: seen(oled, 5, 5) };
  });
  assert.deepEqual(r.sizes, [[50, 75]]);
  assert.equal(r.drawn, 255);
  assert.ok(r.shown > 200);
});

await test('loops run once per frame until stopped or destroyed', async (page) => {
  const r = await page.evaluate(async () => {
    const oled = lib.createBowled('#panel');
    let a = 0,
      b = 0;
    const stop = oled.loop(() => a++);
    oled.loop(() => {
      b++;
      oled.fillRect(0, 0, 4, 4).display();
    });
    await tick(5);
    stop();
    const at = a;
    await tick(5);
    const shown = seen(oled, 1, 1);
    oled.destroy();
    const end = b;
    await tick(5);
    return { at, a, end, b, shown, left: document.querySelector('#panel').innerHTML };
  });
  assert.ok(r.at >= 3);
  assert.equal(r.a, r.at);
  assert.equal(r.b, r.end);
  assert.ok(r.shown > 200);
  assert.equal(r.left, '');
});

await test('the pointer is reported in OLED pixels', async (page) => {
  await page.evaluate(() => {
    const oled = lib.createBowled('#panel', { pitch: 4 });
    window.events = [];
    for (const type of ['down', 'up']) oled.on(type, (p) => events.push([type, p.x, p.y]));
  });
  await page.mouse.move(42, 22);
  await page.mouse.down();
  await page.mouse.move(600, 500);
  await page.mouse.up();
  assert.deepEqual(await page.evaluate(() => events), [
    ['down', 10, 5],
    ['up', 150, 125],
  ]);
});

await test('drawImage scales a picture into the buffer and leaves transparency alone', async (page) => {
  const r = await page.evaluate(() => {
    const oled = lib.createBowled('#panel', { pitch: 4 }),
      source = Object.assign(document.createElement('canvas'), { width: 40, height: 20 }),
      ctx = source.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 20, 20);
    oled.fillRect(10, 0, 10, 10, lib.gray(100)).drawImage(source, 0, 0, { width: 20, height: 10 });
    return [oled.getPixel(2, 2), oled.getPixel(15, 2), oled.getPixel(25, 2)];
  });
  assert.deepEqual(r, [255, 100, 0]);
});

await test('a picture given one side keeps its proportions', async (page) => {
  const r = await page.evaluate(() => {
    const oled = lib.createBowled('#panel', { pitch: 4 }),
      source = Object.assign(document.createElement('canvas'), { width: 800, height: 600 }),
      ctx = source.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 800, 600);
    const box = (options) => {
      oled.clearDisplay().drawImage(source, 0, 0, options);
      return [oled.getPixel(0, 0), oled.getPixel(63, 47), oled.getPixel(64, 47), oled.getPixel(63, 48)];
    };
    return [box({ width: 64 }), box({ height: 48 })];
  });
  assert.deepEqual(r, [
    [255, 255, 0, 0],
    [255, 255, 0, 0],
  ]);
});

await test('zooming the page keeps the pixels on whole device pixels', async (page) => {
  const cdp = engine === 'chromium' ? await page.context().newCDPSession(page) : null;
  if (!cdp) return;
  await page.evaluate(() => {
    window.full = lib.createBowled();
    window.fixed = lib.createBowled('#panel', { width: 100, height: 50, pitch: 3 });
  });
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 727,
    height: 545,
    deviceScaleFactor: 1.1,
    mobile: false,
  });
  await page.waitForFunction(() => devicePixelRatio > 1);
  const r = await page.evaluate(async () => {
    await tick(5);
    return [full, fixed].map(
      (oled) => (oled.canvas.getBoundingClientRect().width * devicePixelRatio) / oled.canvas.width,
    );
  });
  for (const k of r) assert.ok(Math.abs(k - 1) < 0.002, `scaled by ${k}`);
});

await test('destroying a panel undoes its styles and leaves those of the app', async (page) => {
  const r = await page.evaluate(() => {
    const panel = document.querySelector('#panel'),
      size = 'width: 400px; height: 300px;';
    lib.createBowled(panel).destroy();
    const plain = panel.style.cssText === size;
    const oled = lib.createBowled(panel);
    panel.style.background = 'red';
    oled.destroy();
    return {
      plain,
      background: panel.style.background,
      position: panel.style.position,
      overflow: panel.style.overflow,
    };
  });
  assert.ok(r.plain);
  assert.deepEqual([r.background, r.position, r.overflow], ['red', '', '']);
});

await test('the page scrolls under the finger again once nothing listens', async (page) => {
  const r = await page.evaluate(() => {
    const oled = lib.createBowled('#panel'),
      touch = () => oled.canvas.style.touchAction,
      seen = [touch()];
    const offs = ['down', 'move'].map((type) => oled.on(type, () => {}));
    seen.push(touch());
    offs[0]();
    seen.push(touch());
    offs[1]();
    return [...seen, touch()];
  });
  assert.deepEqual(r, ['', 'none', 'none', '']);
});

await test('only the main button presses, and a lost release does not stick', async (page) => {
  await page.evaluate(() => {
    window.oled = lib.createBowled('#panel', { pitch: 4 });
    window.events = [];
    for (const type of ['down', 'up']) oled.on(type, () => events.push(type));
  });
  await page.mouse.move(42, 22);
  for (const button of ['right', 'middle']) await page.mouse.click(42, 22, { button });
  assert.deepEqual(await page.evaluate(() => events), []);
  await page.evaluate(() => {
    oled.canvas.addEventListener('pointerdown', (e) => (window.pressedId = e.pointerId), { once: true });
  });
  await page.mouse.down();
  const r = await page.evaluate(() => {
    const held = oled.pointer.down;
    // what comes after a context menu that took the release: a move with no button
    oled.canvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: pressedId, buttons: 0 }));
    return { held, down: oled.pointer.down, events };
  });
  assert.deepEqual(r, { held: true, down: false, events: ['down', 'up'] });
});

await test('a loop goes on after a frame that throws, and shows what it had drawn', async (page) => {
  const r = await page.evaluate(async () => {
    const oled = lib.createBowled('#panel', { pitch: 4 });
    let frames = 0,
      caught = 0;
    // not to be counted as an error of the page
    const report = window.requestAnimationFrame;
    window.requestAnimationFrame = (fn) =>
      report((now) => {
        try {
          fn(now);
        } catch {
          caught++;
        }
      });
    oled.loop(() => {
      if (frames++) return;
      oled.fillRect(0, 0, 10, 10).display();
      throw new Error('once');
    });
    await tick(6);
    return { frames, caught, shown: seen(oled, 5, 5) };
  });
  assert.equal(r.caught, 1);
  assert.ok(r.frames > 2);
  assert.ok(r.shown > 200);
});

/** Runs parts of the site in the page, as `demo`, with its panel. */
async function addSite(page, contents) {
  const site = await build({
    stdin: {
      contents: `${contents} export { oled, page } from './ui/panel.ts';`,
      resolveDir: fileURLToPath(new URL('../site', import.meta.url)),
    },
    bundle: true,
    globalName: 'demo',
    ignoreAnnotations: true, // keep the side-effect import of the site entry point
    target: 'es2022',
    write: false,
  });
  await page.addStyleTag({ path: 'site/main.css' });
  await page.addScriptTag({ content: site.outputFiles[0].text });
}

await test(
  'the site keeps its copy, controls and sketch on the panel after resizing',
  async (page) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 316, height: 518 });
    await page.route('**/landscape.jpg', (route) => route.fulfill({ path: 'assets/landscape.jpg' }));
    await addSite(page, "import './main.ts';");
    for (const [width, height] of [
      [316, 518],
      [518, 316],
      [1024, 768],
    ]) {
      await page.setViewportSize({ width, height });
      const result = await page.evaluate(async () => {
        await tick();
        const { oled, page } = demo,
          draw = oled.drawText,
          clipped = new Set();
        let sketch = false;
        oled.drawText = function (text, x, y, options) {
          const box = this.measureText(text, options);
          if (x < 0 || x + box.w > this.width) clipped.add(text);
          if (text.startsWith('oled.loop')) sketch = true;
          return draw.call(this, text, x, y, options);
        };
        for (const name of ['title', 'touch', 'dive', 'light', 'motion', 'picture', 'code', 'game', 'start', 'end']) {
          page.go(name);
          page.draw(0, 16);
        }
        oled.drawText = draw;
        return { clipped: [...clipped], sketch };
      });
      assert.deepEqual(result, { clipped: [], sketch: true }, `${width} × ${height}: ${JSON.stringify(result)}`);
    }
  },
  { dpr: 3 },
);

await test('the last links of the site never cover its author', async (page) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/landscape.jpg', (route) => route.fulfill({ path: 'assets/landscape.jpg' }));
  await page.setViewportSize({ width: 885, height: 700 });
  await addSite(page, "export { End } from './scenes/end.ts';");
  const r = await page.evaluate(() => {
    const end = new demo.End(),
      crowded = [];
    for (let w = 150; w < 500; w++) {
      end.layout(w, 200);
      const [source, again] = end.targets,
        { byX, byY } = end.view,
        right = byX + demo.oled.measureText(end.by).w;
      if (byY === source.y && (byX < source.x + source.w || right > again.x)) crowded.push(w);
    }
    return crowded;
  });
  assert.deepEqual(r, []);
});

await test('the ball of the site is let go when a release is lost or a throw refused', async (page) => {
  await addSite(page, "export { Ball } from './ball/ball.ts'; export { Game } from './game/game.ts';");
  const r = await page.evaluate(() => {
    const ball = new demo.Ball(),
      send = (type, x, buttons) =>
        dispatchEvent(new PointerEvent(type, { pointerId: 9, clientX: x, clientY: 90, buttons }));
    Object.assign(ball, { x: 30, y: 30, r: 13 });
    send('pointerdown', 90, 1);
    const held = !!ball.held;
    send('pointermove', 300, 0);
    const stuck = !!ball.held;

    const game = new demo.Game(ball),
      event = (y, timeStamp, type = 'pointermove') => ({ type, clientX: 0, clientY: y, timeStamp });
    game.layout(200, 200);
    ball.docked = true;
    game.progress = 1;
    game.film();
    const rest = game.lane.ball.y;
    const refused = (last) => {
      game.progress = 1;
      const drag = game.grab(event(0, 0));
      if (last) drag.move({}, event(-20, 30));
      const moved = game.lane.ball.y !== rest;
      game.progress = 0;
      drag.end({}, event(last, 60, 'pointerup'));
      return [moved, game.lane.ball.y === rest, game.lane.rolling];
    };
    return { held, stuck, flick: refused(-40), press: refused(0) };
  });
  assert.deepEqual(r, { held: true, stuck: false, flick: [true, true, false], press: [false, true, false] });
});

/** Serves the editor, and opens it. */
async function openEditor(page) {
  const html = await readFile(new URL('../site/editor.html', import.meta.url), 'utf8');
  const js = await build({ entryPoints: ['site/editor.ts'], bundle: true, write: false, target: 'es2022' });
  await page.route('**/editor.html', (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await page.route('**/editor.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: js.outputFiles[0].text }),
  );
  await page.route('**/editor.css', (route) => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto(new URL('/editor.html', page.url()).href);
}

await test('a sketch that froze the page is not run again by itself', async (page) => {
  await openEditor(page);
  const sketch = 'oled.fillScreen().display(); window.ran = true;';
  const reopen = (pending) =>
    page.evaluate(
      ([sketch, pending]) => {
        // after the page has said goodbye, as if it had been killed
        addEventListener('pagehide', () => {
          localStorage.setItem('bowled-sketch', sketch);
          if (pending) localStorage.setItem('bowled-sketch-pending', '1');
        });
      },
      [sketch, pending],
    );
  await reopen(true);
  await page.reload();
  assert.equal(await page.evaluate(() => window.ran), undefined);
  assert.equal(await page.inputValue('#code'), sketch);
  assert.match(await page.textContent('#error'), /did not finish/);
  await page.click('[data-export=toXBM]');
  await page.click('#run');
  assert.equal(await page.evaluate(() => window.ran), true);
  assert.equal(await page.textContent('#error'), '');
  await page.waitForFunction(() => !localStorage.getItem('bowled-sketch-pending'), null, { timeout: 3000 });
  await page.reload();
  assert.equal(await page.evaluate(() => window.ran), true, 'one that ran well starts by itself');
});

await test('the editor works where the browser refuses storage', async (page) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('denied', 'SecurityError');
      },
    }),
  );
  await openEditor(page);
  assert.match(await page.inputValue('#code'), /oled\.loop/);
  await page.fill('#code', 'window.ran = true');
  await page.click('#run');
  assert.equal(await page.evaluate(() => window.ran), true);
});

await test('the editor exports the displayed frame in all formats', async (page) => {
  await openEditor(page);
  await page.fill('#code', 'oled.fillScreen().display().clearDisplay().setOrigin(8,8)');
  await page.click('#run');
  const buttons = await page.locator('[data-export]').all();
  assert.equal(buttons.length, 3);
  for (const button of buttons) {
    await button.click();
    const bytes = (await page.inputValue('#out')).match(/0x../g);
    assert.equal(bytes.length, 1024);
    assert.ok(bytes.every((byte) => byte === '0xff'));
  }
});

await test('the pointer stays down until the last touch ends', async (page) => {
  const states = await page.evaluate(() => {
    const oled = lib.createBowled('#panel'),
      down = [];
    // Synthetic touches have no native pointer to capture.
    oled.canvas.setPointerCapture = () => {};
    const send = (type, pointerId, buttons) => {
      oled.canvas.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId, buttons }));
      down.push(oled.pointer.down);
    };
    send('pointerdown', 3, 1);
    send('pointerdown', 5, 1);
    send('pointerup', 5, 0);
    send('pointermove', 3, 1);
    send('pointercancel', 3, 0);
    return down;
  });
  assert.deepEqual(states, [true, true, true, true, false]);
});

await test('zones leave the tab order and keyboard events alone', async (page) => {
  const r = await page.evaluate(() => {
    const oled = lib.createBowled('#panel');
    oled.canvas.tabIndex = -1;
    const zones = lib.createZones(oled);
    let presses = 0;
    zones.add({ x: 0, y: 0, w: 5, h: 5, press: () => presses++ });
    const before = oled.canvas.tabIndex;
    const allowed = ['Tab', 'Enter', ' '].every((key) =>
      oled.canvas.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true })),
    );
    zones.destroy();
    return [before, allowed, presses, oled.canvas.getAttribute('tabindex')];
  });
  assert.deepEqual(r, [-1, true, 0, '-1']);
});

await test(
  'a failed cross-origin reduction does not taint the next picture',
  async (page) => {
    const url = `http://127.0.0.1:${server.address().port}/image.png`;
    const white = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const ctx = c.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, 64, 64);
      window.clean = c;
      return c.toDataURL();
    });
    await page.route(url, (route) =>
      route.fulfill({ contentType: 'image/png', body: Buffer.from(white.split(',')[1], 'base64') }),
    );
    const r = await page.evaluate(async (url) => {
      const surface = new lib.Surface(4, 4),
        draw = (source) => surface.drawImage(source, 0, 0, { width: 4, height: 4 });
      const image = new Image();
      image.src = url;
      await image.decode();
      try {
        draw(image);
      } catch (e) {
        return [e.name, draw(clean).getPixel(0, 0)];
      }
    }, url);
    assert.deepEqual(r, ['SecurityError', 255]);
  },
  {
    // WebKit logs the SecurityError even when caught.
    expectedConsole: 'Unable to get image data from canvas because the canvas has been tainted by cross-origin data.',
  },
);

await test('zones are hovered, pressed and dragged', async (page) => {
  await page.evaluate(() => {
    window.oled = lib.createBowled('#panel', { pitch: 4 });
    window.log = [];
    window.zones = lib.createZones(oled);
    const zone = (name, x) => ({
      x,
      y: 0,
      w: 20,
      h: 20,
      enter: () => log.push(`enter ${name}`),
      leave: () => log.push(`leave ${name}`),
      press: () => log.push(`press ${name}`),
    });
    zones.add(zone('a', 0));
    zones.add(zone('b', 40));
    zones.add({
      x: 0,
      y: 40,
      w: 20,
      h: 20,
      drag: () => ({ move: ({ x }) => log.push(`move ${x}`), end: () => log.push('end') }),
    });
  });
  const taken = () => page.evaluate(() => log.splice(0));
  await page.mouse.click(20, 20);
  assert.deepEqual(await taken(), ['enter a', 'press a']);
  // pressed on one, let go on another: no press
  await page.mouse.down();
  await page.mouse.move(180, 20);
  await page.mouse.up();
  assert.deepEqual(await taken(), ['leave a', 'enter b']);
  await page.mouse.move(20, 180);
  await page.mouse.down();
  await page.mouse.move(300, 180);
  await page.mouse.up();
  assert.deepEqual(await taken(), ['leave b', 'move 75', 'end']);
  const after = await page.evaluate(() => {
    zones.destroy();
    return [oled.canvas.getAttribute('tabindex'), oled.canvas.style.cursor, oled.canvas.style.touchAction];
  });
  assert.deepEqual(after, [null, '', '']);
});

await test('a list of zones is read as it changes, from its origin', async (page) => {
  await page.evaluate(() => {
    window.oled = lib.createBowled('#panel', { pitch: 4 });
    window.log = [];
    window.zones = lib.createZones(oled);
    window.list = [];
    window.row = 0;
    zones.add(
      () => list,
      () => ({ x: 0, y: row }),
    );
    list.push({ x: 0, y: 0, w: 20, h: 20, press: (e) => log.push(e.type) });
  });
  const taken = () => page.evaluate(() => [log.splice(0), zones.pressed !== null]);
  await page.mouse.click(20, 20);
  assert.deepEqual(await taken(), [['pointerup'], true]);
  await page.evaluate(() => (row = 30));
  await page.mouse.click(20, 20);
  assert.deepEqual(await taken(), [[], false]);
  await page.mouse.click(20, 140);
  assert.deepEqual(await taken(), [['pointerup'], true]);
});

await test('a finger scrolls the page, except on a zone that drags', async (page) => {
  const r = await page.evaluate(() => {
    const oled = lib.createBowled('#panel', { pitch: 4 }),
      zones = lib.createZones(oled),
      drag = () => ({});
    zones.add({ x: 0, y: 0, w: 20, h: 20, drag });
    zones.add({ x: 30, y: 0, w: 20, h: 20, drag, pans: true });
    zones.add({ x: 60, y: 0, w: 20, h: 20, press() {} });
    const stopped = (x) => {
      const box = oled.canvas.getBoundingClientRect(),
        e = new Event('touchstart', { cancelable: true });
      e.changedTouches = [{ clientX: box.left + x, clientY: box.top + 20 }];
      oled.canvas.dispatchEvent(e);
      return e.defaultPrevented;
    };
    return { action: oled.canvas.style.touchAction, stopped: [20, 140, 260, 380].map(stopped) };
  });
  assert.deepEqual(r, { action: '', stopped: [true, false, false, false] });
});

await test('scenes are stacked, drawn when on screen and reached by their name', async (page) => {
  await page.evaluate(() => {
    window.oled = lib.createBowled(document.body, { pitch: 4 });
    window.log = [];
    window.zones = lib.createZones(oled);
    window.scroll = lib.createScroll(oled, { zones });
    const scene = (name, height) =>
      new (class extends lib.Scene {
        targets = [{ x: 0, y: 0, w: 20, h: 20, press: () => log.push(`press ${name}`) }];
        layout() {
          return height;
        }
        draw(_time, _dt, row) {
          log.push(`draw ${name} ${row}`);
          oled.fillRect(0, 0, 20, 20);
        }
      })();
    scroll.start({ first: scene('first', 300), second: scene('second', 300) });
  });
  const frame = () =>
    page.evaluate(async () => {
      await tick();
      log.splice(0);
      scroll.draw(0, 16);
      return log.splice(0);
    });
  assert.deepEqual(await frame(), ['draw first 0']);
  await page.evaluate(() => scroll.go('second'));
  assert.deepEqual(await frame(), ['draw second 0']);
  assert.deepEqual(await page.evaluate(() => [location.hash, scrollY, document.body.style.height]), [
    '#second',
    1200,
    '2400px',
  ]);
  await page.mouse.click(20, 20);
  assert.deepEqual(await page.evaluate(() => log.splice(0)), ['press second']);
  assert.equal(
    await page.evaluate(() => {
      scroll.destroy();
      return document.body.style.height;
    }),
    '',
  );
});

await test('a capped loop keeps its rate on any display', async (page) => {
  const r = await page.evaluate(() => {
    const oled = lib.createBowled('#panel');
    let next;
    window.requestAnimationFrame = (fn) => ((next = fn), 1);
    const count = (hz, fps) => {
      let frames = 0;
      const stop = oled.loop(() => frames++, { fps });
      for (let i = 0; i < hz * 10; i++) next((i * 1000) / hz);
      stop();
      return frames / 10;
    };
    return [
      [60, 50],
      [60, 40],
      [60, 24],
      [144, 60],
      [60, 60],
      [60, 120],
      [60, 0],
    ].map(([hz, fps]) => count(hz, fps) - Math.min(hz, fps || hz));
  });
  for (const off of r) assert.ok(Math.abs(off) <= 0.5, `off by ${r}`);
});

await test('a change of density alone redraws the panel on whole device pixels', async (page) => {
  const widths = await page.evaluate(() => {
    // an emulated density changes without telling the page, so the event is made here
    const queries = [];
    let density = 1;
    Object.defineProperty(window, 'devicePixelRatio', { get: () => density });
    window.matchMedia = (media) => {
      const query = Object.assign(new EventTarget(), { media });
      queries.push(query);
      return query;
    };
    const oled = lib.createBowled('#panel', { width: 100, height: 50, pitch: 3 });
    return [2, 3].map((next) => {
      density = next;
      queries.at(-1).dispatchEvent(new Event('change'));
      return [oled.canvas.width, queries.at(-1).media];
    });
  });
  assert.deepEqual(widths, [
    [600, '(resolution: 2dppx)'],
    [900, '(resolution: 3dppx)'],
  ]);
});

await test('a still picture comes back when the browser restores the canvas', async (page) => {
  const r = await page.evaluate(async () => {
    const { canvas } = lib.createBowled('#panel', { pitch: 4 }).fillScreen().display(),
      ctx = canvas.getContext('2d'),
      light = () => ctx.getImageData(1, 1, 1, 1).data[0];
    await tick();
    const before = light();
    ctx.reset();
    const lost = light();
    canvas.dispatchEvent(new Event('contextrestored'));
    return [before, lost, light()];
  });
  assert.deepEqual(r, [255, 0, 255]);
});

await test('a lost release is not a press, and a zone that goes away ends its drag', async (page) => {
  await page.evaluate(() => {
    window.oled = lib.createBowled('#panel', { pitch: 4 });
    window.log = [];
    window.zones = lib.createZones(oled);
    oled.canvas.addEventListener('pointerdown', (e) => (window.pressedId = e.pointerId));
    const drag = () => ({ end: (_, e) => log.push(`end ${e.type}`) });
    zones.add({ x: 0, y: 0, w: 20, h: 20, press: () => log.push('press') });
    window.remove = zones.add({ x: 40, y: 0, w: 20, h: 20, drag });
    zones.add({ x: 0, y: 40, w: 20, h: 20, drag });
  });
  await page.mouse.move(20, 20);
  await page.mouse.down();
  await page.evaluate(() =>
    oled.canvas.dispatchEvent(
      new PointerEvent('pointermove', { pointerId: pressedId, buttons: 0, clientX: 20, clientY: 20 }),
    ),
  );
  await page.mouse.up();
  assert.deepEqual(await page.evaluate(() => log.splice(0)), []);
  await page.mouse.move(180, 20);
  await page.mouse.down();
  await page.evaluate(() => remove());
  await page.mouse.up();
  assert.deepEqual(await page.evaluate(() => log.splice(0)), ['end pointercancel']);
  await page.mouse.move(20, 180);
  await page.mouse.down();
  await page.evaluate(() => zones.destroy());
  await page.mouse.up();
  assert.deepEqual(await page.evaluate(() => log.splice(0)), ['end pointercancel']);
});

await test('scenes follow the address, and new ones replace those before', async (page) => {
  await page.evaluate(() => {
    window.oled = lib.createBowled(document.body, { pitch: 4 });
    window.log = [];
    window.zones = lib.createZones(oled);
    window.scroll = lib.createScroll(oled, { zones });
    window.scene = (name) =>
      new (class extends lib.Scene {
        targets = [{ x: 0, y: 0, w: 20, h: 20, press: () => log.push(name) }];
        layout() {
          return 300;
        }
        draw() {}
      })();
    scroll.start({ a: scene('a'), b: scene('b'), c: scene('c') });
  });
  const at = (y) => page.waitForFunction((y) => scrollY === y, y, { timeout: 3000 });
  await page.evaluate(() => (location.hash = 'b'));
  await at(1200);
  // the browser goes back to where the page was, not to the top of the scene
  await page.evaluate(() => scrollTo(0, 1300));
  await page.evaluate(() => tick());
  await page.evaluate(() => (location.hash = 'c'));
  await at(2400);
  await page.goBack();
  await at(1300);

  await page.evaluate(() => {
    scroll.start({ d: scene('d'), e: scene('e') });
    scrollTo(0, 0);
    // what has no zone of its own must not answer for the scenes that are gone
    scroll.start({ f: Object.assign(scene('f'), { targets: [] }) });
  });
  await page.mouse.click(20, 20);
  assert.deepEqual(await page.evaluate(() => log), []);
});

await test('loops wait while the panel is out of sight, unless told not to', async (page) => {
  const r = await page.evaluate(async () => {
    document.body.style.height = '4000px';
    const count = (options) => {
      const div = document.body.appendChild(document.createElement('div'));
      div.style.cssText = 'width:100px;height:100px';
      const oled = lib.createBowled(div, options),
        seen = { frames: 0, longest: 0 };
      oled.loop((_, delta) => {
        seen.frames++;
        seen.longest = Math.max(seen.longest, delta);
      });
      return seen;
    };
    const waiting = count(),
      running = count({ pauseHidden: false });
    const frames = () => [waiting.frames, running.frames];
    await tick(5);
    scrollTo(0, 3000);
    await tick(5);
    const away = frames();
    await tick(20);
    const later = frames();
    scrollTo(0, 0);
    await tick(10);
    return { away, later, back: frames(), longest: waiting.longest };
  });
  assert.equal(r.later[0], r.away[0]);
  assert.ok(r.later[1] > r.away[1]);
  assert.ok(r.back[0] > r.later[0]);
  assert.ok(r.longest < 200, 'the wait is not one long frame');
});

await test('a container that is hidden for a while keeps its picture', async (page) => {
  const r = await page.evaluate(async () => {
    const div = document.querySelector('#panel'),
      oled = lib.createBowled(div),
      state = () => [oled.width, oled.height, oled.buffer.every((v) => v === 255)];
    oled.fillScreen().display();
    div.style.display = 'none';
    await tick();
    const hidden = state();
    div.style.display = '';
    await tick();
    const back = state();
    div.style.width = '200px';
    await tick();
    return { hidden, back, resized: state(), seen: seen(oled, 40, 70) };
  });
  assert.deepEqual(r, { hidden: [100, 75, true], back: [100, 75, true], resized: [50, 75, true], seen: 255 });
});

await test('a resolution is made of whole pixels, one at least', async (page) => {
  const r = await page.evaluate(() => {
    const { width, height } = lib.createBowled('#panel', { width: 10.4, height: 3.6 }),
      refused = [0, -1, NaN, Infinity].map((width) => {
        try {
          lib.createBowled('#panel', { width, height: 4 });
        } catch (e) {
          return e.name;
        }
      });
    return { width, height, refused, canvases: document.querySelectorAll('canvas').length };
  });
  assert.deepEqual(r, { width: 10, height: 4, refused: Array(4).fill('RangeError'), canvases: 1 });
});

await test('any name in the address is safe, and one with accents is found', async (page) => {
  const rows = await page.evaluate(() => {
    const oled = lib.createBowled(document.body, { pitch: 4 }),
      scroll = lib.createScroll(oled);
    class Scene extends lib.Scene {
      layout = () => 300;
      draw() {}
    }
    const rows = [];
    for (const hash of ['__proto__', 'toString', '%', 'città']) {
      scrollTo(0, 0);
      history.replaceState(null, '', `#${hash}`);
      scroll.start({ uno: new Scene(), città: new Scene() });
      rows.push(scroll.row);
    }
    return rows;
  });
  assert.deepEqual(rows, [0, 0, 0, 300]);
});

await test('scroll restores the origin and clip when a partially visible scene throws', async (page) => {
  const r = await page.evaluate(() => {
    const oled = lib.createBowled(document.body, { pitch: 4 }),
      scroll = lib.createScroll(oled);
    class Scene extends lib.Scene {
      layout = () => 300;
      draw() {
        throw new Error(`origin ${oled.getOriginY()}`);
      }
    }
    scroll.start({ first: new Scene(), second: new Scene() });
    // Only the last 75 rows of the first scene are visible.
    scrollTo(0, 225 * oled.pitch);
    try {
      scroll.draw(0, 16);
    } catch (e) {
      return {
        error: e.message,
        origin: oled.getOriginY(),
        lit: oled.fillScreen().buffer.every((v) => v === 255),
      };
    }
  });
  assert.deepEqual(r, { error: 'origin -225', origin: 0, lit: true });
});

await test('leaving a zone can destroy all zones before the next one is entered', async (page) => {
  await page.evaluate(() => {
    window.calls = { leave: 0, enter: 0 };
    window.zones = lib.createZones(lib.createBowled('#panel'));
    zones.add({
      x: 0,
      y: 0,
      w: 20,
      h: 20,
      leave() {
        calls.leave++;
        calls.cleared = zones.hovered === null;
        zones.destroy();
      },
    });
    zones.add({ x: 20, y: 0, w: 20, h: 20, enter: () => calls.enter++ });
  });
  await page.mouse.move(20, 20);
  await page.mouse.move(100, 20);
  assert.deepEqual(await page.evaluate(() => [calls, zones.hovered]), [{ leave: 1, enter: 0, cleared: true }, null]);
});

await test('zones that are destroyed let go of what is under the pointer', async (page) => {
  await page.evaluate(() => {
    window.log = [];
    window.zones = lib.createZones(lib.createBowled('#panel'));
    zones.add({ x: 0, y: 0, w: 50, h: 50, enter: () => log.push('enter'), leave: () => log.push('leave') });
  });
  await page.mouse.move(20, 20);
  assert.deepEqual(await page.evaluate(() => (zones.destroy(), log)), ['enter', 'leave']);
});

await test('keys are read on the focused panel only, and let go when it loses the focus', async (page) => {
  await page.evaluate(() => {
    window.oled = lib.createBowled('#panel');
    window.keys = lib.createKeys(oled);
    window.log = [];
    for (const type of ['down', 'up']) keys.on(type, (code) => log.push(`${type} ${code}`));
    window.prevented = [];
    addEventListener('keydown', (e) => prevented.push(e.defaultPrevented));
  });
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await page.evaluate(() => [log, prevented.splice(0)]), [[], [false]]);
  await page.evaluate(() => oled.canvas.focus());
  await page.keyboard.down('ArrowLeft');
  await page.keyboard.down('ArrowLeft');
  await page.keyboard.down('a');
  assert.deepEqual(await page.evaluate(() => [...keys.down]), ['ArrowLeft', 'KeyA']);
  assert.deepEqual(await page.evaluate(() => prevented.splice(0)), [true, true, false]);
  await page.evaluate(() => oled.canvas.blur());
  assert.deepEqual(await page.evaluate(() => [log, keys.down.size]), [
    ['down ArrowLeft', 'down KeyA', 'up ArrowLeft', 'up KeyA'],
    0,
  ]);
  const after = await page.evaluate(() => (keys.destroy(), oled.canvas.getAttribute('tabindex')));
  assert.equal(after, null);
});

await test('each touch is followed on its own, and the pointer is as before', async (page) => {
  const r = await page.evaluate(() => {
    const oled = lib.createBowled('#panel', { pitch: 4 }),
      touches = lib.createTouches(oled),
      log = [],
      box = oled.canvas.getBoundingClientRect();
    for (const type of ['down', 'move', 'up']) touches.on(type, (t) => log.push([type, t.id, t.x, t.y]));
    // Synthetic touches have no native pointer to capture.
    oled.canvas.setPointerCapture = () => {};
    const send = (type, pointerId, x, buttons = 1) =>
      oled.canvas.dispatchEvent(
        new PointerEvent(type, { pointerType: 'touch', pointerId, buttons, clientX: box.left + x, clientY: box.top }),
      );
    send('pointerdown', 3, 40);
    send('pointerdown', 5, 80);
    const [first] = touches.all;
    send('pointermove', 3, 120);
    const both = touches.all.map((t) => [t.id, t.x]),
      live = first.x,
      down = oled.pointer.down,
      action = oled.canvas.style.touchAction;
    send('pointerup', 3, 120, 0);
    send('pointercancel', 5, 80, 0);
    const left = touches.all.length;
    touches.destroy();
    return { log, both, live, down, action, left, after: oled.canvas.style.touchAction };
  });
  assert.deepEqual(r, {
    log: [
      ['down', 3, 10, 0],
      ['down', 5, 20, 0],
      ['move', 3, 30, 0],
      ['up', 3, 30, 0],
      ['up', 5, 20, 0],
    ],
    both: [
      [3, 30],
      [5, 20],
    ],
    live: 30,
    down: true,
    action: 'none',
    left: 0,
    after: '',
  });
});

await test('touches that pan leave the page scrolling under a finger', async (page) => {
  const action = await page.evaluate(() => {
    const oled = lib.createBowled('#panel');
    lib.createTouches(oled, { pans: true });
    return oled.canvas.style.touchAction;
  });
  assert.equal(action, '');
});

/** A panel with a field over it, and where on the page the left edge of each of its characters is. */
const withField = (page, value, options = {}) =>
  page.evaluate(
    async ([value, options]) => {
      window.oled = lib.createBowled('#panel', { width: 100, height: 75 });
      window.ui = lib.createUI(oled);
      window.field = ui.textField({ x: 5, y: 10, w: 90, label: 'Name', value, ...options });
      oled.loop((time) => {
        oled.clearDisplay();
        ui.draw(time);
        oled.display();
      });
      await document.fonts.ready;
      await tick();
      const box = oled.canvas.getBoundingClientRect(),
        edges = [...value, ''].map((_, i) => box.left + (9 + lib.widthOf(value.slice(0, i))) * oled.pitch);
      return { edges, y: box.top + 18 * oled.pitch, pitch: oled.pitch };
    },
    [value, options],
  );
const selected = (page) => page.evaluate(() => [field.element.selectionStart, field.element.selectionEnd]);

for (const dpr of [1, 1.5, 2])
  await test(
    `a click in a text field lands between the letters as they are drawn, at density ${dpr}`,
    async (page) => {
      const { edges, y, pitch } = await withField(page, 'Illì WM 漢 i.'),
        found = [];
      for (const x of edges) {
        await page.mouse.click(x + pitch / 4, y);
        found.push((await selected(page))[0]);
      }
      assert.deepEqual(
        found,
        edges.map((_, i) => i),
      );
    },
    { dpr },
  );

await test('an accent typed apart from a letter the font lacks it on keeps the rest in place', async (page) => {
  const { edges, y, pitch } = await withField(page, 'i\u0304i\u0304xyz');
  await page.mouse.click(edges[6] + pitch / 4, y);
  assert.deepEqual(await selected(page), [6, 6]);
});

await test('a drag and a double click select what is under them, drawn inverted', async (page) => {
  const { edges, y } = await withField(page, 'Città di Milano');
  await page.mouse.move(edges[2], y);
  await page.mouse.down();
  await page.mouse.move(edges[7], y, { steps: 3 });
  await page.mouse.up();
  assert.deepEqual(await selected(page), [2, 7]);
  const lit = await page.evaluate(async () => {
    await tick();
    const { buffer, width } = oled.snapshot(),
      at = (i) => buffer[13 * width + 9 + lib.widthOf(field.value.slice(0, i))];
    return [at(1), at(3), at(8)];
  });
  assert.deepEqual(lit, [0, 255, 0]);
  await page.mouse.dblclick((edges[10] + edges[11]) / 2, y);
  // Windows also takes the space after a word, but this is the last
  assert.deepEqual(await selected(page), [9, 15]);
});

await test('text longer than its field scrolls with the caret, and is still where it is drawn', async (page) => {
  const value = 'Il mio villaggio è più in là, oltre il fiume';
  const { y, pitch } = await withField(page, value);
  await page.evaluate(() => field.focus());
  await page.keyboard.press('End');
  const end = await page.evaluate(async () => {
    await tick();
    const box = oled.canvas.getBoundingClientRect(),
      scrolled = Math.round(field.element.scrollLeft / oled.pitch);
    return { scrolled, left: box.left + (9 - scrolled) * oled.pitch, width: lib.widthOf(field.value) };
  });
  assert.ok(Math.abs(end.scrolled - (end.width - 83)) <= 1, JSON.stringify(end));
  const before = await page.evaluate(() => lib.widthOf(field.value.slice(0, -4)));
  await page.mouse.click(end.left + (before + 0.5) * pitch, y);
  assert.deepEqual(await selected(page), [value.length - 4, value.length - 4]);
});

await test('a text field is typed in, tells its value and keeps the keys from the panel', async (page) => {
  await withField(page, '', { maxLength: 5 });
  await page.evaluate(() => {
    window.keys = lib.createKeys(oled);
    window.log = [];
    field.on('input', (value) => log.push(value));
    keys.on('down', (code) => log.push(code));
    field.focus();
  });
  await page.keyboard.type('a è漢bcd');
  const r = await page.evaluate(() => {
    field.value = 'set';
    return { log, value: field.value, label: field.element.getAttribute('aria-label') };
  });
  assert.deepEqual(r, { log: ['a', 'a ', 'a è', 'a è漢', 'a è漢b'], value: 'set', label: 'Name' });
});

await test('controls work with the pointer and the keyboard, in the order they are added', async (page) => {
  const { edges, y } = await withField(page, 'x');
  const at = await page.evaluate(async () => {
    window.log = [];
    window.sound = ui.checkbox({ x: 5, y: 30, label: 'Sound' });
    window.ok = ui.button({ x: 5, y: 50, label: 'OK' });
    sound.on('input', (checked) => log.push(checked));
    window.off = ok.on('press', () => log.push('press'));
    await tick();
    const box = oled.canvas.getBoundingClientRect();
    return (window.at = [sound, ok].map((c) => [
      box.left + (c.x + c.w - 2) * oled.pitch,
      box.top + (c.y + c.h / 2) * oled.pitch,
    ]));
  });
  await page.mouse.click(...at[0]);
  await page.mouse.click(...at[1]);
  await page.mouse.click(edges[0], y);
  // Safari on a Mac skips buttons with Tab unless told otherwise
  if (engine !== 'webkit') {
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => log.splice(2)), [false, 'press']);
  }
  const r = await page.evaluate(() => {
    off();
    ok.element.click();
    const reached = () => document.elementFromPoint(...at[1]) === ok.element,
      before = reached();
    ok.hidden = true;
    return { log: log.slice(0, 2), before, after: reached(), pointer: oled.pointer.down };
  });
  assert.deepEqual(r, { log: [true, 'press'], before: true, after: false, pointer: false });
});

await test('without a loop, change tells when to draw again', async (page) => {
  const r = await page.evaluate(async () => {
    const oled = lib.createBowled('#panel', { width: 100, height: 75 }),
      ui = lib.createUI(oled),
      states = [],
      field = ui.textField({ x: 0, y: 0, w: 60, label: 'Name', value: 'ab', draw: (_, s) => states.push(s) });
    let calls = 0;
    ui.on('change', () => {
      calls++;
      ui.draw();
    });
    ui.draw();
    await tick();
    const still = calls;
    field.focus();
    field.element.setSelectionRange(1, 2);
    await tick(6);
    const { focused, caret, selection, x } = states.at(-1);
    return { still, called: calls > 0, focused, caret, selection, x };
  });
  assert.deepEqual(r, { still: 0, called: true, focused: true, caret: null, selection: { x: 10, w: 6 }, x: 4 });
});

await test('the styles of the page do not move or show the native controls', async (page) => {
  await page.addStyleTag({
    content: `body #panel input { padding: 90px !important; width: 50px !important; letter-spacing: 9px; color: red; display: block; border: 5px solid }`,
  });
  const { edges, y, pitch } = await withField(page, 'Milano');
  await page.mouse.click(edges[4] + pitch / 4, y);
  assert.deepEqual(await selected(page), [4, 4]);
  const shown = await page.evaluate(() => {
    field.hidden = true;
    const { color, display } = getComputedStyle(field.element);
    return { color, display };
  });
  assert.deepEqual(shown, { color: 'rgba(0, 0, 0, 0)', display: 'none' });
});

await test('controls follow a panel whose pitch changes, and leave nothing behind', async (page) => {
  const r = await page.evaluate(async () => {
    const box = document.querySelector('#panel'),
      oled = lib.createBowled(box, { width: 100, height: 75 }),
      ui = lib.createUI(oled),
      ok = ui.button({ x: 10, y: 10, w: 20, label: 'OK' }),
      place = () => {
        const c = oled.canvas.getBoundingClientRect(),
          r = ok.element.getBoundingClientRect();
        return [(r.left - c.left) / oled.pitch, (r.top - c.top) / oled.pitch, r.width / oled.pitch].map(Math.round);
      },
      before = [oled.pitch, ...place()];
    box.style.width = '230px';
    await tick(4);
    const after = [oled.pitch, ...place()];
    ui.destroy();
    oled.destroy();
    return { before, after, left: box.childElementCount };
  });
  assert.deepEqual(r, { before: [4, 10, 10, 20], after: [2, 10, 10, 20], left: 0 });
});

if (engine === 'chromium')
  await test('what an input method is working on is underlined', async (page) => {
    await withField(page, 'ab');
    await page.evaluate(() => {
      field.focus();
      field.element.setSelectionRange(1, 1);
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: 'かな', selectionStart: 2, selectionEnd: 2 });
    const underline = () =>
      page.evaluate(async () => {
        await tick();
        const { buffer, width } = oled.snapshot();
        return [...buffer.subarray(24 * width + 8, 24 * width + 32)].map((v) => (v ? 1 : 0)).join('');
      });
    assert.match(await underline(), /^0{7}1{11,12}0+$/);
    await cdp.send('Input.insertText', { text: '仮名' });
    assert.match(await underline(), /^0+1?0+$/);
    assert.equal(await page.evaluate(() => field.value), 'a仮名b');
  });

await browser.close();
server.close();
process.exitCode = failed ? 1 : 0;
