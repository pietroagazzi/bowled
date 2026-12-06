import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BAYER, WHITE, fade, ink, luma, mix, parseInk } from '../src/core/paint/ink.ts';
import { effects, registerEffect, effectRegistry, type EffectName } from '../src/registry/effects.ts';
import { applyRun, makeRun } from '../src/core/animation/transition.ts';
import { snapshot } from '../src/shared/region.ts';
import { disturb, evaluate } from '../src/core/animation/field.ts';
import { fields, registerField, fieldRegistry, fieldOf, type FieldName } from '../src/registry/fields.ts';
import { perPixel } from '../src/plugin/field.ts';
import { quantize } from '../src/core/paint/image.ts';
import { Surface, glyphMask, measure } from '../src/core/paint/surface.ts';
import { advance, coverage, glyph, glyphRow, LINE, type Glyph } from '../src/font/glyphs.ts';
import { buildFont } from '../src/font/ttf.ts';
import type { PointerInfo } from '../src/plugin/paint.ts';
import { meshOf, voxels } from '../src/elements/model/mesh.ts';
import { surfaces, registerSurface, type MeshName } from '../src/registry/surfaces.ts';
import { programs, registerProgram, programOf, type ProgramName } from '../src/registry/programs.ts';
import { iconRows, registerIcon, type IconName } from '../src/registry/icons.ts';
import { EYE, Raster } from '../src/elements/model/raster.ts';
import { onAssetChange } from '../src/plugin/registry.ts';

/** The 1× styles written the direct way, as a reference for the rule that works at every scale. */
function referenceMask(g: Glyph, bold: boolean, italic: boolean) {
  const w = g.w + (bold ? 1 : 0) + (italic ? 1 : 0),
    data = new Uint8Array(w * LINE);
  for (let y = 0; y < LINE; y++) {
    const dx = italic && y < 7 ? 1 : 0; // one cell only: the advance has room for no more
    const row = glyphRow(g, y, bold);
    for (let x = 0; x < 6; x++) if (row & (32 >> x)) data[y * w + x + dx] = 255;
  }
  return { w, data };
}

test('font covers ASCII, Italian and Latin-1 letters', () => {
  for (let c = 0x20; c < 0x7f; c++) assert.ok(glyph(String.fromCharCode(c)), String.fromCharCode(c));
  for (const ch of 'àèéìíòóùúÀÈÉÌÒÙçñäöüßåøæœ€£') assert.ok(glyph(ch), ch);
});

test('glyphs fit their box and have no NaN rows', () => {
  for (const ch of coverage()) {
    const g = glyph(ch)!;
    assert.equal(g.rows.length, LINE);
    assert.ok(g.w >= 1 && g.w <= 5, ch);
    for (const r of g.rows) assert.ok(r < 32 && (r & ((1 << (5 - g.w)) - 1)) === 0, `${ch} wider than ${g.w}`);
  }
});

test('derived bold and italic at scale 1 match the original pixels', () => {
  for (const ch of coverage())
    for (const [bold, italic] of [
      [true, false],
      [false, true],
      [true, true],
    ]) {
      const got = glyphMask(ch, 1, bold, italic)!,
        want = referenceMask(glyph(ch)!, bold, italic);
      assert.equal(got.w, want.w, `${ch} ${bold} ${italic}`);
      assert.deepEqual(got.data, want.data, `${ch} ${bold} ${italic}`);
    }
});

test('derived styles at larger scales fit their advance box', () => {
  for (const k of [2, 3, 4, 6])
    for (const ch of coverage())
      for (const [bold, italic] of [
        [true, false],
        [false, true],
        [true, true],
      ]) {
        const m = glyphMask(ch, k, bold, italic)!;
        assert.equal(m.data.length, m.w * LINE * k);
        assert.ok(m.w <= advance(glyph(ch)!, bold, false) * k, `${ch} ${k}x ${bold} ${italic}`);
      }
});

test('ttf tables are well formed', () => {
  for (const mono of [false, true]) {
    const f = buildFont(mono ? 'Bowled Mono' : 'Bowled Sans', true, mono),
      v = new DataView(f.buffer);
    assert.equal(v.getUint32(0), 0x10000);
    for (let i = 0; i < v.getUint16(4); i++) {
      const off = v.getUint32(12 + i * 16 + 8),
        len = v.getUint32(12 + i * 16 + 12);
      assert.equal(off % 4, 0);
      assert.ok(off + len <= f.length);
    }
  }
});

test('surface clips, chains, scopes and blends', () => {
  const s = new Surface().resize(10, 10);
  s.with({ clip: { x0: 2, y0: 2, x1: 5, y1: 5 } }, () => s.rect(0, 0, 10, 10, WHITE));
  assert.equal(s.buf.filter(Boolean).length, 9);
  assert.deepEqual(s.clip, { x0: 0, y0: 0, x1: 10, y1: 10 });
  s.text('ciao', 0, -3, ink(80));
  assert.equal(measure('ciao'), 5 + 1 + 1 + 1 + 5 + 1 + 5 + 1);
  assert.equal(mix(0, 200, 0.5), 100);
  assert.equal(fade(ink(7), 0.5), ink(7, 128));
  assert.equal(ink(300, -10), ink(255, 0));
  assert.equal(ink(-5, 999), ink(0, 255));
  assert.equal(s.clear().px(0, 0, ink(200, 128)).get(0, 0), 100);
  s.fill(0, 0, 10, 10, WHITE, { shade: 1 });
  assert.ok(s.get(5, 0) === 255 && s.get(5, 5) < 160 && s.get(5, 5) > 60, 'shade fades downwards');
  s.clear().frame(0, 0, 6, 6, WHITE, { dash: 1 }).circle(3, 3, 2, WHITE, { filled: true });
  assert.equal(s.get(3, 3), 255);
});

test('effects stay in 0-1, start from the old content and end on the new', () => {
  const s = new Surface();
  for (const [name, fx] of Object.entries(effects)) {
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 32; x++) {
        const v = fx(x, y, 32, 16, x, y, 16, 8);
        assert.ok(v >= 0 && v <= 1, `${name} ${v}`);
      }
    s.resize(32, 16);
    const r = { x: 0, y: 0, w: 32, h: 16 },
      before = snapshot(s, r),
      lit = 255;
    s.rect(0, 0, 32, 16, WHITE);
    const run = makeRun(name, 0, 100, 0);
    assert.equal(applyRun(s, r, before, run, -1), false);
    assert.ok(
      s.buf.every((v) => v === 0),
      `${name} must start dark`,
    );
    s.rect(0, 0, 32, 16, WHITE);
    applyRun(s, r, before, run, 99.99);
    assert.ok(
      s.buf.every((v) => v === lit),
      `${name} must end lit`,
    );
  }
});

test('effects start from a point', () => {
  for (const name of ['iris', 'ink']) {
    assert.ok(effects[name](0, 0, 32, 16, 0, 0, 0, 0) < effects[name](31, 15, 32, 16, 31, 15, 0, 0), name);
    assert.ok(effects[name](31, 15, 32, 16, 31, 15, 32, 16) < effects[name](0, 0, 32, 16, 0, 0, 32, 16), name);
  }
});

test('fields are continuous: a block is the same seen whole or in parts', () => {
  const box = { x: -20, y: -10, w: 70, h: 50 };
  for (const [name, field] of Object.entries(fields))
    for (const t of [0, 1234, 98765432]) {
      const whole = evaluate(field, 70, 50, -20, -10, t, null, box).slice();
      assert.ok(new Set(whole).size > 4, `${name} is not flat at ${t}`);
      for (const [x, y, w, h] of [
        [0, 0, 33, 50],
        [33, 0, 37, 21],
        [33, 21, 37, 29],
      ]) {
        const part = evaluate(field, w, h, x - 20, y - 10, t, null, box);
        for (let j = 0; j < h; j++)
          for (let i = 0; i < w; i++)
            assert.equal(part[j * w + i], whole[(y + j) * 70 + x + i], `${name} at ${x + i},${y + j}`);
      }
    }
});

test('fields saturate instead of wrapping around', () => {
  // dark next to full light, with no edge in between, is what an overflow looks like
  const pull = {
    x: 60,
    y: 40,
    near: 1,
    down: 1,
    presses: [
      { x: 30, y: 30, t: 900 },
      { x: 80, y: 50, t: 600 },
    ],
  };
  for (let t = 1000; t < 60000; t += 3700) {
    const v = evaluate(fields.contour, 120, 80, 0, 0, t, pull);
    for (let y = 8; y < 72; y++)
      for (let x = 8; x < 112; x++) {
        let lit = true;
        for (let j = -4; lit && j <= 4; j++) for (let i = -4; lit && i <= 4; i++) lit = v[(y + j) * 120 + x + i] > 180;
        assert.ok(!lit, `solid patch at ${x},${y}, t=${t}`);
      }
  }
});

test('the pointer disturbs only what is near it, presses travel and die out', () => {
  const bend = new Float32Array(200 * 100),
    sum = () => bend.reduce((a, b) => a + Math.abs(b), 0);
  assert.equal(disturb(bend, 200, 100, 0, 0, { x: 50, y: 50, near: 1, down: 0, presses: [] }, 0), true);
  assert.ok(bend[50 * 200 + 50] > 0.4 && bend[50 * 200 + 120] === 0);
  bend.fill(0);
  disturb(bend, 200, 100, 0, 0, { x: 0, y: 0, near: 0, down: 0, presses: [{ x: 100, y: 50, t: 0 }] }, 400);
  assert.ok(bend[50 * 200 + 130] > 0.2 && bend[50 * 200 + 100] === 0, 'a ring');
  bend.fill(0);
  assert.equal(
    disturb(bend, 200, 100, 0, 0, { x: 0, y: 0, near: 0, down: 0, presses: [{ x: 100, y: 50, t: 0 }] }, 2000),
    false,
  );
  assert.equal(sum(), 0);
  assert.deepEqual(
    [
      ...evaluate(
        perPixel((x, y) => (x + y) / 4 - 0.25),
        2,
        2,
        1,
        0,
        0,
        null,
      ).subarray(0, 4),
    ],
    [0, 63, 63, 127],
  );
});

test('the old linear animations are gone', () => {
  for (const name of ['wave', 'scan', 'bars'])
    assert.ok(!(name in fields) && !(name in effects) && !(name in programs), name);
});

const away: PointerInfo = { x: -99, y: -99, vx: 0, vy: 0, inside: false, held: false };

test('programs draw inside their box, and answer to the pointer', () => {
  for (const [name, make] of Object.entries(programs)) {
    const shot = (p: (i: number) => PointerInfo) => {
      const s = new Surface(),
        run = make(48, 32);
      s.resize(60, 40);
      for (let i = 0; i < 60; i++) {
        s.clear();
        s.ox = s.oy = 4;
        run(s, 4000 + i * 33, WHITE, p(i));
      }
      return s;
    };
    const s = shot(() => away);
    assert.ok(
      s.buf.some((v) => v > 40),
      `${name} is dark`,
    );
    if (['rain', 'life', 'cube', 'spectrum', 'ripples', 'stars'].includes(name)) continue;
    for (let y = 0; y < 40; y++)
      for (let x = 0; x < 60; x++)
        if (x < 4 || y < 4 || x >= 52 || y >= 36) assert.equal(s.buf[y * 60 + x], 0, `${name} leaks at ${x},${y}`);
    const held = shot((i) => ({ x: 12 + (i % 24), y: 16, vx: 0.03, vy: 0, inside: true, held: i > 20 }));
    assert.ok(held.buf.filter((v, i) => Math.abs(v - s.buf[i]) > 24).length > 30, `${name} ignores the pointer`);
  }
});

test('fluid and water stay finite under abuse', () => {
  for (const name of ['fluid', 'water']) {
    const s = new Surface(),
      run = programs[name](40, 24);
    s.resize(40, 24);
    for (let i = 0; i < 600; i++)
      run(s, i * 17, WHITE, {
        x: ((i * 37) % 60) - 10,
        y: ((i * 23) % 40) - 8,
        vx: 9,
        vy: -9,
        inside: i % 7 !== 0,
        held: i % 3 > 0,
      });
    for (let i = 0; i < 2000; i++) run(s, 11000 + i * 17, WHITE, away);
    assert.ok(new Set(s.buf).size > 3, `${name} froze`);
  }
});

test('meshes: grids match so that surfaces can morph, voxels hide inner faces', () => {
  const all = Object.values(surfaces).map(meshOf);
  for (const m of all) {
    assert.equal(m.points.length, all[0].points.length);
    assert.ok(
      m.points.every((v) => Math.abs(v) <= 1.05),
      'fits the unit sphere',
    );
    assert.ok(m.quads.every((i) => i * 3 < m.points.length));
  }
  assert.deepEqual(
    Object.keys(surfaces).filter((n) => !meshOf(surfaces[n]).side),
    ['shell', 'moebius'],
    'only these are open',
  );
  assert.equal(voxels(['#'], 1).quads.length / 4, 6);
  assert.equal(voxels(['##'], 1).quads.length / 4, 10);
  assert.equal(voxels(['##', '##'], 2).quads.length / 4, 24);
  assert.equal(voxels([]).quads.length, 0);
});

test('raster: the near side is lit from the side of the light, the far side is hidden', () => {
  const r = new Raster(),
    n = new Float32Array(meshOf(surfaces.sphere).points),
    p = new Float32Array(n.length);
  r.resize(40, 40, 1);
  for (let o = 0; o < n.length; o += 3) {
    const iz = 1 / (EYE - n[o + 2]);
    p.set([20 + n[o] * iz * 60, 20 + n[o + 1] * iz * 60, iz], o);
  }
  r.relight('solid', -1, -1, 0.5);
  // resolve() only covers the pixels that can be lit: put them back in the whole 40×40 picture
  const image = () => {
    const light = r.resolve('solid', 1),
      { x, y, w, h } = r.lit,
      full = new Uint8Array(40 * 40);
    for (let j = 0; j < h; j++) full.set(light.subarray(j * w, j * w + w), (y + j) * 40 + x);
    return full;
  };
  r.clear();
  // normals follow the winding, and the grid of the sphere winds inwards
  r.fill(
    p,
    n.map((v) => -v),
    meshOf(surfaces.sphere).quads,
    'solid',
    false,
  );
  const out = image();
  r.clear();
  r.fill(
    p,
    n.map((v) => -v),
    meshOf(surfaces.sphere).quads,
    'solid',
    false,
    meshOf(surfaces.sphere).side,
  );
  assert.deepEqual(image(), out, 'skipping the far side changes nothing');
  assert.ok(out[14 * 40 + 14] > out[26 * 40 + 26] + 80, `${out[14 * 40 + 14]} ${out[26 * 40 + 26]}`);
  assert.equal(out[0], 0);
  assert.ok(Math.abs(1 / r.depth[20 * 40 + 20] - (EYE - 1)) < 0.02, 'the front of the sphere wins');
});

test('dithering keeps the requested number of levels', () => {
  const d = new Uint8ClampedArray(16 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 7) % 256));
  for (const dither of ['bayer', 'floyd'] as const) {
    const out = quantize(d, 16, 16, { dither, levels: 2, contrast: 1 });
    assert.deepEqual(
      [...new Set(out)].map((c) => c & 255).sort((a, b) => a - b),
      [0, 255],
    );
  }
});

test('there is no colour: every CSS colour becomes light', () => {
  for (const c of ['rgb(255, 0, 0)', 'rgb(0, 255, 0)', 'rgb(0, 0, 255)', 'rgba(255, 176, 46, 0.5)'])
    assert.ok(parseInk(c) <= 0xffff, c);
  assert.equal(parseInk('rgb(255, 255, 255)'), WHITE);
  for (const c of ['#fff', '#ffffff', '#FFF', '#ffff', '#ffffffff']) assert.equal(parseInk(c), WHITE, c);
  assert.equal(parseInk('#0e0e0e'), ink(14));
  assert.equal(parseInk('#80808080'), ink(128, 128));
  assert.equal(parseInk('#f008'), ink(luma(255, 0, 0), 0x88));
  assert.ok(luma(0, 255, 0) > luma(255, 0, 0) && luma(255, 0, 0) > luma(0, 0, 255));
  for (let v = 0; v < 256; v++) assert.equal(luma(v, v, v), v, 'greys are untouched');
  assert.equal(new Surface().buf.BYTES_PER_ELEMENT, 1);
});

test('tones: the panel keeps to its levels, shades keep their mean, text stays solid', () => {
  assert.deepEqual(
    [...BAYER].sort((a, b) => a - b),
    Array.from({ length: 64 }, (_, i) => i),
    'the matrix is a permutation',
  );
  const s = new Surface();
  s.resize(64, 64);
  for (const tones of [2, 3, 4, 16]) {
    s.tones = tones;
    const step = 255 / (tones - 1),
      levels = new Set(Array.from({ length: tones }, (_, i) => Math.round(i * step)));
    for (const v of [0, 40, 100, 128, 200, 255]) {
      s.clear();
      s.rect(0, 0, 64, 64, ink(v));
      s.dither(5, 3);
      assert.ok(
        s.buf.every((x) => levels.has(x)),
        `${tones} tones, ${v}`,
      );
      assert.ok(Math.abs(s.buf.reduce((a, b) => a + b, 0) / s.buf.length - v) < 3, `${tones} tones, mean of ${v}`);
    }
  }
  s.tones = 2;
  s.clear();
  s.text('Testo', 0, 0, ink(120));
  const n = s.buf.filter(Boolean).length;
  s.dither();
  assert.ok(n > 40 && s.buf.filter((v) => v === 255).length === n, 'no holes in dim text');
});

test('registries: register* helpers and open-union name types', () => {
  const customEffect: EffectName = 'test-custom-effect';
  const customField: FieldName = 'test-custom-field';
  const customProgram: ProgramName = 'test-custom-program';
  const customSurface: MeshName = 'test-custom-surface';
  const customIcon: IconName = 'test-custom-icon';

  registerEffect(customEffect, () => 0.5, 0.35);
  assert.equal(makeRun(customEffect, 0, 100, WHITE).soft, 0.35);
  delete effects[customEffect];

  registerField(
    customField,
    perPixel(() => 1),
  );
  assert.equal(evaluate(fields[customField], 2, 2, 0, 0, 0, null)[0], 255);
  delete fields[customField];

  registerProgram(customProgram, () => (s) => {
    s.px(0, 0, WHITE);
  });
  const s = new Surface().resize(4, 4);
  programs[customProgram](4, 4)(s, 0, WHITE, { x: 0, y: 0, vx: 0, vy: 0, inside: false, held: false });
  assert.equal(s.buf[0], 255);
  delete programs[customProgram];

  registerSurface(customSurface, (u, v) => [u - 0.5, v - 0.5, 0]);
  assert.ok(meshOf(surfaces[customSurface]).points.length > 0);
  delete surfaces[customSurface];

  registerIcon(customIcon, [
    '########',
    '........',
    '........',
    '........',
    '........',
    '........',
    '........',
    '........',
  ]);
  assert.equal(iconRows(customIcon)?.[0], 0xff);
});

test('registries: undoing an override brings the previous asset back', () => {
  const fade = effects.fade;
  let changes = 0;
  const unsubscribe = onAssetChange(() => changes++);
  const undo = registerEffect('fade', effects.wipe, 0.5);
  assert.equal(effects.fade.soft, 0.5);
  assert.equal(effects.wipe.soft, undefined, 'the function itself is left alone');
  undo();
  assert.equal(effects.fade, fade);
  assert.equal(effects.fade.soft, 1);
  const first = registerEffect('test-stacked', effects.wipe),
    second = registerEffect('test-stacked', effects.iris);
  first();
  assert.equal(effects['test-stacked'], effects.iris, 'a later registration is not undone');
  second();
  delete effects['test-stacked'];
  unsubscribe();
  assert.equal(changes, 5);
});

test('registries: undoing out of order never brings an undone asset back', () => {
  const first = registerEffect('test-order', effects.wipe),
    second = registerEffect('test-order', effects.iris);
  first();
  second();
  assert.equal(effects['test-order'], undefined);
  const fade = effects.fade;
  const a = registerEffect('fade', effects.wipe),
    b = registerEffect('fade', effects.iris);
  a();
  assert.equal(effects.fade, effects.iris);
  b();
  assert.equal(effects.fade, fade);
});

test('registries: a field program registered under another name stays', () => {
  const undo = registerProgram('test-alias', programs.tide);
  assert.equal(programs['test-alias'], programs.tide);
  undo();
  assert.equal(programs['test-alias'], undefined);
  const plasma = programs.plasma,
    back = registerProgram('tide', plasma),
    tide = programs.tide;
  assert.equal(tide, plasma);
  back();
  assert.notEqual(programs.tide, plasma);
});

test('registries: names from markup never reach Object.prototype', () => {
  for (const name of ['constructor', 'toString', '__proto__']) {
    assert.equal(effectRegistry.get(name), undefined);
    assert.equal(makeRun(name, 0, 100, WHITE).effect, effects.dissolve);
    assert.equal(fieldRegistry.get(name), undefined);
    assert.equal(fieldOf(name), fields.plasma);
    assert.equal(programOf(name), programs.plasma);
    assert.equal(iconRows(name), null);
  }
});

test('a field registered later is a program too, until a program takes its name', () => {
  const keys = Object.keys(programs),
    plasma = programs.plasma,
    water = programs.water;
  const undo = registerField(
    'test-late',
    perPixel(() => 1),
  );
  assert.ok('test-late' in programs);
  assert.equal(programOf('test-late'), programOf('test-late'), 'one factory, so that animations do not restart');
  const own = () => () => {};
  const undoOwn = registerProgram('test-late', own);
  registerField(
    'test-late',
    perPixel(() => 0),
  )();
  assert.equal(programs['test-late'], own);
  undoOwn();
  undo();
  assert.ok(!('test-late' in programs));

  const undoPlasma = registerField(
    'plasma',
    perPixel(() => 1),
  );
  assert.notEqual(programs.plasma, plasma, 'overriding a field overrides its program');
  undoPlasma();
  assert.equal(programs.plasma, plasma);
  // undoing a program leaves the name to the field that arrived meanwhile
  const undoFirst = registerProgram('test-late', own),
    undoField = registerField(
      'test-late',
      perPixel(() => 1),
    );
  undoFirst();
  assert.equal(programs['test-late'], programOf('test-late'));
  assert.ok('test-late' in programs && programs['test-late'] !== own);
  undoField();
  assert.ok(!('test-late' in programs));
  registerField(
    'water',
    perPixel(() => 1),
  )();
  assert.equal(programs.water, water);
  assert.deepEqual(Object.keys(programs), keys);
});
