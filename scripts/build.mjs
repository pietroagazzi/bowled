import { build } from 'esbuild';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gzipSync } from 'node:zlib';

fs.rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: {
    index: 'src/index.ts',
    interact: 'src/interact/index.ts',
    input: 'src/input/index.ts',
    ui: 'src/ui/index.ts',
    motion: 'src/motion/index.ts',
    scroll: 'src/scroll/index.ts',
    formats: 'src/formats/index.ts',
    space: 'src/space/index.ts',
  },
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  splitting: true,
  chunkNames: 'chunk-[hash]',
  sourcemap: true,
});

const kb = (n) => `${(n / 1024).toFixed(1).padStart(6)} KiB`;
// what is imported on its own has a budget of its own
const OPTIONAL = {
  'interact.js': 2 * 1024,
  'input.js': 2 * 1024,
  'ui.js': 4 * 1024,
  'motion.js': 2 * 1024,
  'scroll.js': 1024,
  'formats.js': 4 * 1024,
  'space.js': 8 * 1024,
};
let total = 0;
for (const file of fs.readdirSync('dist').filter((f) => f.endsWith('.js'))) {
  const data = fs.readFileSync(`dist/${file}`),
    gzip = gzipSync(data, { level: 9 }).length;
  if (OPTIONAL[file]) assert.ok(gzip <= OPTIONAL[file], `${file} exceeds its ${kb(OPTIONAL[file]).trim()} gzip budget`);
  else total += gzip;
  console.log(`${file.padEnd(24)} ${kb(data.length)}  ${kb(gzip)} gzip`);
}
console.log(`total ${kb(total).trim()} gzip, separate imports excluded`);
assert.ok(total <= 20 * 1024, `JavaScript bundles exceed the 20 KiB gzip budget (${kb(total).trim()})`);
