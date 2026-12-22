import { context } from 'esbuild';
import fs from 'node:fs';

const out = 'site-dist';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
fs.copyFileSync('site/index.html', `${out}/index.html`);
fs.copyFileSync('site/editor.html', `${out}/editor.html`);
fs.copyFileSync('site/og.png', `${out}/og.png`);
fs.copyFileSync('assets/bowled.svg', `${out}/bowled.svg`);
fs.copyFileSync('assets/landscape.jpg', `${out}/landscape.jpg`);

const serve = process.argv.includes('--serve');
const ctx = await context({
  entryPoints: ['site/main.ts', 'site/main.css', 'site/editor.ts', 'site/editor.css'],
  outdir: out,
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: !serve,
  sourcemap: true,
  logLevel: 'info',
});

if (serve) {
  await ctx.serve({ servedir: out, port: 4173 });
} else {
  await ctx.rebuild();
  await ctx.dispose();
}
