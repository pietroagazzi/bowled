# Bowled

![A sketch typed on the panel, then a bowling strike and the name Bowled][cover]

Bowled draws a black-and-white OLED panel of square pixels in the browser. You
draw on it from JavaScript, as on a screen driven by an Arduino: clear, draw,
then `display()`. The API follows Adafruit GFX without the limits of a
microcontroller. It has no runtime dependencies.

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
- A canvas panel rendered with WebGL, with a Canvas 2D fallback, that does no
  work when nothing changes.
- Separate imports, which cost nothing unless you use them: `/interact` for the
  pointer, `/scroll` for scrolling pages, `/motion` for tweens and transitions,
  `/formats` to export pictures to real displays, and `/space`, a small 3D
  renderer (experimental).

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
