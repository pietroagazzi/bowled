import { build } from 'esbuild';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gzipSync } from 'node:zlib';

fs.rmSync('dist', { recursive: true, force: true });
const [, styles] = await Promise.all([
  build({
    entryPoints: { index: 'src/index.ts', elements: 'src/elements/index.ts', plugin: 'src/plugin/index.ts' },
    outdir: 'dist',
    bundle: true,
    format: 'esm',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    splitting: true,
    chunkNames: 'chunk-[hash]',
    sourcemap: true,
  }),
  // the stylesheet is also shipped as a file, for SSR and no-flash setups
  build({ entryPoints: ['src/core/styles.ts'], bundle: true, format: 'esm', write: false }),
]);
const { css } = await import(`data:text/javascript,${encodeURIComponent(styles.outputFiles[0].text)}`);
fs.writeFileSync('dist/style.css', css.trim() + '\n');

const kb = (n) => `${(n / 1024).toFixed(1).padStart(6)} KiB`;
let total = 0;
for (const file of fs.readdirSync('dist').filter((f) => f.endsWith('.js'))) {
  const data = fs.readFileSync(`dist/${file}`),
    gzip = gzipSync(data, { level: 9 }).length;
  total += gzip;
  console.log(`${file.padEnd(24)} ${kb(data.length)}  ${kb(gzip)} gzip`);
}
console.log(`total ${kb(total).trim()} gzip`);
assert.ok(total <= 55 * 1024, `JavaScript bundles exceed the 55 KiB gzip budget (${kb(total).trim()})`);
