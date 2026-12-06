import assert from 'node:assert/strict';
import { test } from 'node:test';
import { definePlugin, defineEffect, perPixel } from '../src/plugin/index.ts';
import { builtinTransitions } from '../src/builtin/transitions.ts';
import { applyRun, makeRun } from '../src/core/animation/transition.ts';
import { WHITE } from '../src/core/paint/ink.ts';
import { Surface } from '../src/core/paint/surface.ts';
import { controlOf, registerControl } from '../src/registry/controls.ts';
import { effects } from '../src/registry/effects.ts';
import { fields } from '../src/registry/fields.ts';
import { use } from '../src/registry/install.ts';

// the registries of programs, surfaces and icons are imported by the tests themselves:
// this file runs in a process of its own, where they have not loaded yet
const square = (): [number, number, number] => [0, 0, 0];
const dot = ['#'];

test('plugins: effects and fields are installed at once and taken back', () => {
  const fade = effects.fade;
  const pack = definePlugin({
    name: 'retro',
    effects: { fade: defineEffect({ delay: () => 0.5, soft: 0.4 }), 'test-spiral': () => 0 },
    fields: { 'test-liquid': perPixel(() => 1) },
  });
  const remove = use(pack);
  assert.equal(effects.fade.soft, 0.4);
  assert.ok(effects['test-spiral'] && fields['test-liquid']);
  assert.equal(use(pack), remove, 'the same plugin is not installed twice');
  remove();
  assert.equal(effects.fade, fade);
  assert.equal(effects['test-spiral'], undefined);
  assert.equal(fields['test-liquid'], undefined);
  const again = use(pack);
  remove();
  assert.ok(effects['test-spiral'], 'an old remover leaves a new installation alone');
  again();
  assert.equal(effects['test-spiral'], undefined);
});

test('plugins: controls are part of the core, installed at once', () => {
  const rating = { match: 'input.rating', paint: () => null },
    el = { localName: 'input', matches: (s: string) => s === 'input.rating' } as unknown as Element;
  const builtin = controlOf(el)!;
  assert.equal(builtin.match, 'input');
  const remove = use(definePlugin({ name: 'stars', controls: { rating } }));
  assert.equal(controlOf(el), rating);
  const tag = { match: 'input', paint: () => null },
    back = registerControl('input', tag);
  assert.equal(controlOf(el), rating, 'a selector wins over a bare tag');
  remove();
  assert.equal(controlOf(el), tag);
  back();
  assert.equal(controlOf(el), builtin);
});

test('plugins: among equal controls the last registration wins, even under an old name', () => {
  const el = { localName: 'p', matches: () => true } as unknown as Element;
  for (const match of ['.x', 'p']) {
    const make = () => ({ match, paint: () => null }),
      first = make(),
      other = make(),
      again = make();
    const a = registerControl('test-a', first),
      b = registerControl('test-b', other),
      c = registerControl('test-a', again);
    assert.equal(controlOf(el), again, match);
    c();
    assert.equal(controlOf(el), other, match);
    b();
    assert.equal(controlOf(el), first, match);
    a();
  }
});

test('plugins: a name is a transition if one has it, otherwise an effect', () => {
  const slow = { duration: 1234, prepare: () => () => {} };
  const remove = use(definePlugin({ name: 'moves', transitions: { iris: slow, 'test-move': slow } }));
  for (const name of ['iris', 'test-move']) {
    const run = makeRun(name, 0, undefined, WHITE);
    assert.equal(run.transition, slow, name);
    assert.equal(run.duration, 1234, name);
  }
  assert.equal(makeRun('test-move', 0, 90, WHITE).duration, 90);
  assert.equal(makeRun(effects.wipe, 0, undefined, WHITE).transition, undefined);
  remove();
  assert.equal(makeRun('iris', 0, undefined, WHITE).effect, effects.iris);
  assert.equal(makeRun('test-move', 0, undefined, WHITE).effect, effects.dissolve);
  assert.equal(makeRun('constructor', 0, undefined, WHITE).transition, undefined);
});

test('transitions: nothing before the start, the element alone at the end, backwards when reversed', () => {
  const s = new Surface(),
    r = { x: 2, y: 1, w: 4, h: 3 },
    before = new Uint8Array(12).fill(10),
    seen: number[] = [];
  s.resize(8, 5);
  const marks = {
    prepare: () => (out: Uint8Array, from: Uint8Array, to: Uint8Array, p: number) => {
      seen.push(p, from[0], to[0]);
      out.fill(99);
    },
  };
  const at = (reverse: boolean, now: number) => {
    s.buf.fill(50);
    const done = applyRun(s, r, before, run(reverse), now);
    return [s.buf[1 * 8 + 2], s.buf[0], done];
  };
  const run = (reverse: boolean) => makeRun(marks, 0, 100, WHITE, reverse);
  assert.deepEqual(at(false, -1), [10, 50, false]);
  assert.deepEqual(at(false, 25), [99, 50, false]);
  assert.deepEqual(at(false, 100), [50, 50, true]);
  assert.deepEqual(at(true, 25), [99, 50, false]);
  assert.deepEqual(at(true, 0), [50, 50, false]);
  assert.deepEqual(at(true, 100), [10, 50, true]);
  assert.deepEqual(seen, [0.25, 10, 50, 0.75, 10, 50]);
});

test('transitions: the built-in ones end on the element and leave the background still', () => {
  const info = { x: 0, y: 0, w: 12, h: 6, box: { x: 0, y: 0, w: 12, h: 6 }, ox: 6, oy: 3, spark: WHITE };
  const from = Uint8Array.from({ length: 72 }, (_, i) => (i % 12 < 6 ? 40 : 0)),
    to = from.slice(),
    out = new Uint8Array(72);
  to[3 * 12 + 5] = 255;
  for (const [name, transition] of Object.entries(builtinTransitions)) {
    const frame = transition.prepare(info);
    frame(out, from, to, 1);
    assert.deepEqual(out, to, name);
    frame(out, from, to, 0.5);
    // every cell shows the background there, or light taken from the element's one cell
    assert.ok(
      out.every((v, i) => v === from[i] || v > from[i]),
      name,
    );
    assert.ok(out.filter((v, i) => v !== from[i]).length <= 8, name);
  }
});

test('transitions: each slide travels the way it is named', () => {
  const info = { x: 0, y: 0, w: 20, h: 20, box: { x: 0, y: 0, w: 20, h: 20 }, ox: 10, oy: 10, spark: WHITE };
  const from = new Uint8Array(400),
    to = new Uint8Array(400),
    out = new Uint8Array(400);
  to[10 * 20 + 10] = 255;
  // where the element's one cell is shown while on its way
  const at = (name: keyof typeof builtinTransitions) => {
    builtinTransitions[name].prepare(info)(out, from, to, 0.6);
    const i = out.indexOf(255);
    return [(i % 20) - 10, Math.floor(i / 20) - 10];
  };
  assert.deepEqual(at('slide-left'), [1, 0], 'still to the right of its place');
  assert.deepEqual(at('slide-right'), [-1, 0]);
  assert.deepEqual(at('slide-up'), [0, 1], 'still below its place');
  assert.deepEqual(at('slide-down'), [0, -1]);
});

test('transitions: the geometry comes from the whole element, not from its visible part', () => {
  const s = new Surface(),
    seen: unknown[] = [];
  s.resize(30, 20);
  const probe = { prepare: (i: unknown) => (seen.push(i), (out: Uint8Array) => out.fill(0)) };
  const run = makeRun(probe, 0, 100, WHITE),
    box = { x: 4, y: 15, w: 10, h: 12 };
  applyRun(s, { x: 4, y: 15, w: 10, h: 5 }, new Uint8Array(50), run, 50, { box, ox: 100, oy: 200 });
  assert.deepEqual(seen, [
    { x: 104, y: 215, w: 10, h: 5, box: { x: 104, y: 215, w: 10, h: 12 }, ox: 5, oy: 6, spark: WHITE },
  ]);
});

test('plugins: unknown kinds are refused before anything is registered', () => {
  const pack = { name: 'newer', effects: { 'test-newer': () => 0 }, behaviours: {} };
  assert.throws(() => use(pack), /"newer" has unknown keys: behaviours/);
  assert.equal(effects['test-newer'], undefined);
});

test('plugins: what elements use is held until their registries load', async () => {
  const kept = definePlugin({
    name: 'kept',
    fields: { 'test-both': perPixel(() => 1) },
    programs: { 'test-both': () => () => {}, 'test-kept': () => () => {} },
    surfaces: { 'test-kept': square },
    icons: { 'test-kept': dot },
  });
  const dropped = definePlugin({ name: 'dropped', programs: { 'test-dropped': () => () => {} } });
  const broken = definePlugin({
    name: 'broken',
    surfaces: { 'test-broken': square },
    icons: { 'test-broken': null as never },
  });
  use(kept);
  use(dropped)();
  use(broken);

  const logged = console.error,
    errors: unknown[] = [];
  console.error = (message: unknown) => errors.push(message);
  const { programs } = await import('../src/registry/programs.ts');
  const { surfaces } = await import('../src/registry/surfaces.ts');
  const { iconRows } = await import('../src/registry/icons.ts');
  console.error = logged;

  assert.equal(
    programs['test-both'],
    kept.programs!['test-both'],
    'its own program wins over the field of the same name',
  );
  assert.equal(programs['test-kept'], kept.programs!['test-kept']);
  assert.equal(surfaces['test-kept'], square);
  assert.equal(iconRows('test-kept')![0], 128);
  assert.equal(programs['test-dropped'], undefined);
  assert.equal(surfaces['test-broken'], undefined, 'a plugin that fails is removed whole');
  assert.deepEqual(errors, ['bowled: plugin "broken" removed']);

  use(kept)();
  assert.equal(programs['test-both'], undefined);
  assert.equal(surfaces['test-kept'], undefined);
  assert.equal(iconRows('test-kept'), null);
});

test('plugins: a failing installation leaves nothing behind', () => {
  const pack = definePlugin({ name: 'half', effects: { 'test-half': () => 0 }, icons: { 'test-half': null as never } });
  assert.throws(() => use(pack), TypeError);
  assert.equal(effects['test-half'], undefined);
});
