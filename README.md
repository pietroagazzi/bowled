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

Use regular HTML or the `ui` factories. Pass a selector such as
`createBowled('#panel')` to render a single container.

## License

[MIT](LICENSE)
