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

## License

[MIT](LICENSE)
