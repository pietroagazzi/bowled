# Bowled

![Bowled logo](assets/bowled.svg)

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

### 3D objects

`<bowled-model>` fits its object in its own box at rest. Zoomed, it grows past
the box, over the rest of the display and out of any scroll container, up to
covering the screen, and paints above everything but popovers. Use `max-zoom`
(`ui.model('knot', { maxZoom: 3 })`) to cap how far it can grow. Drag and pinch
still have to start on the box.

## Development

Use Node 24, the pnpm version pinned in `package.json`, and
[pre-commit](https://pre-commit.com/) 4.4 or newer. The browser checks use the
installed Google Chrome by default.

```sh
pnpm install --frozen-lockfile
pre-commit install
```

- `pnpm run format` formats sources and Markdown. Use ASCII and up to 80
  characters per line in Markdown.
- `pnpm run check` checks formatting, Markdown and types, runs unit tests and
  enforces a 55 KiB gzip budget for the build.
- `pnpm run site:dev` serves the showcase in `site/` on port 4173, and
  `pnpm run site` builds it into `site-dist/` for GitHub Pages.
- `pnpm run bench` measures scrolling with 5,000 elements at 1920 x 1080.
- `pnpm run test:e2e` runs the full browser suite. Add a name fragment to
  filter.

At commit time, the hooks format staged files, lint Markdown with rumdl, check
TypeScript and run the unit tests. Stage formatting changes and retry. Before a
push, the hooks run `check` and the scroll benchmark. GitHub Actions runs
`check` and the full browser suite, benchmark included, using Playwright
Chromium.

The benchmark checks median rebuild time below 30 ms and median paint and
present time below 10 ms. To run it with the same browser as CI:

```sh
pnpm exec playwright-core install --no-shell chromium
BOWLED_BROWSER=chromium pnpm run bench
```

## Releasing

Set `version` in `package.json`, then push the matching `v` tag, such as
`v0.1.0`. GitHub Actions runs the checks and the full browser suite, then
publishes to npm through trusted publishing, without a stored token.

## License

[MIT](LICENSE)
