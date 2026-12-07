# Bowled

Bowled renders HTML as a black-and-white OLED panel of square pixels. It keeps
the native DOM for text selection, forms, keyboard navigation and screen
readers. It has no runtime dependencies.

## Preview

![A chrome knot, caustics and a marquee](assets/bowled-preview.gif)

## Quick start

```sh
pnpm add @agazzipietro/bowled
```

```ts
import { createBowled } from '@agazzipietro/bowled';
import { ui } from '@agazzipietro/bowled/elements';

createBowled();
document.body.append(
  ui.heading(1, 'Hello', { enter: 'ink' }),
  ui.button('Press', { variant: 'solid' }),
);
```

Use regular HTML or the `ui` factories. To render a single container, create a
display when the container mounts and destroy it during cleanup.

```ts
const display = createBowled('#panel', { renderer: 'auto', boot: false });
display.configure({ pitch: 3 });

// When the panel unmounts
display.destroy();
```

`renderer`, `styles`, `boot`, and `bootDuration` are creation options.
`configure()` accepts `BowledRuntimeOptions` for settings such as pitch, glow,
and tones, and throws if passed a creation option. Use `display.boot()` to play
a power-on effect on demand.

## Known limitations

These apply to version 0.1.0.

### HTML and CSS

Bowled paints the DOM itself and covers only part of what a browser renders.

- Text from `::before` and `::after` is invisible.
- Text inside shadow roots is invisible, including that of third-party web
  components.
- Modal `<dialog>` elements show their box but not their text. Use the `popover`
  attribute for overlays.
- CSS backgrounds and borders are drawn by the browser, not as pixels. Use the
  `--bowled-bg` and `--bowled-border` custom properties instead.
- Rotated text is painted unrotated.
- `<iframe>` and `<object>` content is not converted to pixels.

### Text, controls and media

- There is no colour: everything is rendered as light levels.
- Emoji are left blank. Only symbols included in the built-in font are drawn.
- Date, time, month, week, file and colour inputs keep their native appearance,
  in greyscale.
- Cross-origin images and videos need CORS headers. Without them they are shown
  natively in greyscale, with a CSS pixel mask.

### Browser support

The full end-to-end suite runs on Chromium only. Firefox and WebKit run a
smaller set of smoke tests with the Canvas 2D renderer.

## License

[MIT](LICENSE)
