import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../src', import.meta.url));

/** Every `[file, imported file]` pair of the sources, relative to `src`. */
const imports = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .flatMap((file) =>
    [...readFileSync(join(src, file), 'utf8').matchAll(/(?:from|import\() *'(\.[^']+)'/g)].map(
      ([, spec]) => [file, relative(src, join(src, dirname(file), spec))] as const,
    ),
  );

const offenders = (from: string, allowed: (target: string) => boolean) =>
  imports.filter(([file, target]) => file.startsWith(from) && !allowed(target)).map((pair) => pair.join(' -> '));

const under =
  (...folders: string[]) =>
  (target: string) =>
    folders.some((f) => target.startsWith(f));

test('built-in assets use only the contracts, shared helpers and drawing primitives', () => {
  assert.ok(imports.length > 100);
  assert.deepEqual(offenders('builtin/', under('builtin/', 'plugin/', 'shared/', 'core/paint/')), []);
  assert.deepEqual(offenders('plugin/', under('plugin/', 'shared/', 'core/paint/')), []);
});

test('the core reaches assets through the registries', () => {
  assert.deepEqual(
    offenders('core/', (t) => !t.startsWith('builtin/')),
    [],
  );
});
