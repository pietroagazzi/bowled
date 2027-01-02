# Bowled

![A sketch typed on the panel, then a bowling strike and the name Bowled][cover]

Bowled is a pixel display for the web. It turns any element, or the whole page,
into a screen of glowing square pixels that you draw on from JavaScript, as you
would on an Arduino: clear, draw, then `display()`.

It has the look of a small OLED, with 256 levels of grey, and an API that
follows Adafruit GFX without the limits of a microcontroller. It has no runtime
dependencies.

## Beta

Bowled is in beta. Backward compatibility is not guaranteed: the API may break
from one beta version to the next. Pin an exact version, and read the
[changelog](CHANGELOG.md) before you upgrade.

## Quick start

```sh
pnpm add @agazzipietro/bowled
```

```ts
import { createBowled, INVERSE } from '@agazzipietro/bowled';

const oled = createBowled(document.body, { pitch: 4 });

oled.loop((time) => {
  oled.clearDisplay();
  oled.drawRoundRect(0, 0, oled.width, oled.height, 4);
  oled.setCursor(8, 8).setTextSize(2).println('Hello');
  oled.fillCircle(oled.width / 2 + Math.sin(time / 500) * 40, 45, 6, INVERSE);
  oled.display();
});
```

## What is in it

- A drawing API in the style of Adafruit GFX: lines, shapes, text, bitmaps,
  sprites and dithered images.
- A panel on a 2D canvas, which is not repainted while the picture stays the
  same.
- Separate imports, which cost nothing unless you use them: `/interact` for the
  pointer, `/input` for keys and multi-touch, `/ui` for text fields and other
  controls, `/scroll` for scrolling pages, `/motion` for tweens and transitions,
  `/formats` to export pictures to real displays, and `/space`, a small 3D
  renderer (experimental).

## Text alignment

`drawText` takes an `align` option: `left` (the default), `center` or `right`.
It says which part of each line is at `x`.

```ts
oled.drawText('Title', oled.width / 2, 0, { align: 'center' });
oled.drawText(score, oled.width, 0, { align: 'right' });
```

## Keys and touches

`/input` gives each a state to read in `loop()`, and `on` for when it changes.

```ts
import { createKeys, createTouches } from '@agazzipietro/bowled/input';

const keys = createKeys(oled); // keys.down.has('ArrowLeft')
const touches = createTouches(oled); // touches.all

keys.on('down', (code) => code === 'Space' && jump());
```

Keys are read only while the panel has the focus, which a click on it gives.

## Text fields and controls

`/ui` has a text field, a checkbox and a button. Each is a native element that
nobody sees, placed over the panel and drawn in its pixels, so keyboard layouts,
input methods, copy and paste, Tab and screen readers work as on any page.

```ts
import { createUI } from '@agazzipietro/bowled/ui';

const ui = createUI(oled);
const name = ui.textField({ x: 4, y: 4, w: 80, label: 'Name', maxLength: 12 });
const sound = ui.checkbox({ x: 4, y: 28, label: 'Sound' });
const ok = ui.button({ x: 4, y: 46, label: 'OK' });

ok.on('press', () => start(name.value, sound.checked));

oled.loop((time) => {
  oled.clearDisplay();
  ui.draw(time); // without the time, the caret does not blink
  oled.display();
});
```

- Without a `loop()`, draw again when `ui.on('change', …)` calls: a value, the
  focus, the selection or a press has changed.
- A control that is not drawn can still be reached. Set `hidden`, or call its
  `destroy()`, when it leaves the screen.
- `label` is what screen readers say. A text field does not show it.
- `draw(surface, state)` in the options replaces the look of a control. In a
  text field, draw the text with the built-in font from `state.x`, which is
  where the browser has it.
- `x` and `y` start at the top left of the panel: call `ui.draw()` with the
  origin there.
- Call `ui.destroy()` before you destroy the panel.

## Fonts

Bowled supports Adafruit GFX fonts in addition to its built-in font. It does not
include any: use a `.h` file from the library's `Fonts` folder or create one
with `fontconvert`. Check the font's license before use.

```ts
import { parseGFXFont } from '@agazzipietro/bowled/formats';

const source = await (await fetch('FreeSans9pt7b.h')).text();

oled.setFont(parseGFXFont(source));
oled.setCursor(0, 16).print('Hello');
oled.setFont(); // back to the built-in font
```

## How it works

Bowled borrows the look and the workflow of an OLED screen, but it does not
emulate any display hardware or controller: the panel is a `<canvas>` element.

### The framebuffer

A `Surface` is a `Uint8Array` with one byte per pixel: 256 levels of grey, where
0 is off and 255 is fully lit. Drawing is JavaScript that writes into this
array, on the CPU; the one exception is pictures given to `drawImage`, which the
browser first resizes on a canvas. There is no WebGL or WebGPU, and the 3D
renderer in `/space` also works in software.

The panel is a `Surface` with a second buffer, which holds what has been
submitted to the screen. Drawing changes only the first one.

### From the buffer to the screen

1. `display()` compares the two buffers, four pixels at a time, copies what
   changed and records the range of rows that differ.
2. The screen is updated at the end of a `loop()` frame, or else in the next
   animation frame, so several calls to `display()` are painted together.
3. The changed rows are turned from bytes into RGBA and written to a hidden
   canvas as large as the panel resolution.
4. `drawImage` copies that canvas onto the visible one, enlarged without
   smoothing, so each pixel becomes a solid square.

The side of a square is a whole number of device pixels. The requested `pitch`
is rounded to fit, and `oled.pitch` holds the value in use.

Unlit pixels are shown as a very dark grey (14 out of 255), not pure black, and
darker values are raised to it. `capture({ scaled: false })` returns the values
of the buffer as they are.

### What it costs

- Drawing calls cost CPU time in proportion to the pixels they touch.
- `display()` reads the whole buffer, even when nothing has changed.
- Only changed rows are converted, but `drawImage` enlarges the whole panel
  every time, even for a single changed pixel.

Large panels that animate on every frame are the heaviest case. Their frame
times have not been measured.

## Development

```sh
pnpm install
pnpm run check
pnpm run test:e2e
pnpm run site:dev
```

`site:dev` also serves `editor.html`: write a sketch, see it on a panel, and
copy the picture as a C array.

## License

MIT

[cover]: assets/bowled-preview.gif
