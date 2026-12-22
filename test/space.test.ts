import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Surface } from '../src/index.ts';
import {
  boxMesh,
  combine,
  createMesh,
  extrudeMesh,
  Lamp,
  latheMesh,
  rotate,
  Space,
  tubeMesh,
  type Mesh,
  type SpaceObject,
  type Vector,
} from '../src/space/index.ts';

function scene(objects: SpaceObject[]): Space {
  const space = new Space(100, 100);
  space.camera.look([0, 80, 80], [0, 0, 0]);
  space.lamps = [new Lamp({ from: [-60, 60, 0], reach: 60 })];
  space.floor = { shade: 0.4 };
  space.objects = objects;
  space.render();
  return space;
}

const at = (space: Space, x: number, y: number, z: number): number => {
  const [px, py] = space.camera.project(x, y, z);
  return space.light[Math.floor(py) * space.width + Math.floor(px)];
};

const close = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  Array.from(a).forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-6, `${Array.from(a)} is not ${Array.from(b)}`));

test('objects cast a shadow away from the lamp', () => {
  for (const object of [{ mesh: boxMesh(12, 20, 12) }, { radius: 9, at: [0, 9, 0] as Vector }]) {
    const space = scene([object]);
    assert.ok(at(space, 15, 0, 0) < at(space, -20, 0, 0) * 0.6, 'the far side is dark');
    assert.ok(at(space, -20, 0, 0) > 80, 'the near side is lit');
    space.lamps[0].power = 0;
    space.render();
    assert.ok(Math.abs(at(space, 15, 0, 0) - at(space, -20, 0, 0)) < 3, 'no lamp, no shadow');
  }
});

test('each lamp casts its own shadow, and lights that of the other', () => {
  const space = scene([{ mesh: boxMesh(12, 20, 12) }]),
    alone = at(space, 15, 0, 0);
  space.lamps.push(new Lamp({ from: [60, 60, 0], reach: 60 }));
  space.render();
  assert.ok(at(space, 15, 0, 0) > alone + 40);
  assert.ok(at(space, 15, 0, 0) < at(space, 0, 0, 25), 'where both reach there is more');
});

test('the scale of a scene does not change the picture', () => {
  const picture = (k: number) => {
    const space = new Space(80, 80);
    space.camera.look([0, 80 * k, 80 * k], [0, 0, 0]);
    space.lamps = [new Lamp({ from: [-60 * k, 60 * k, 0], reach: 60 * k })];
    space.floor = { shade: 0.4, polish: 0.3 };
    space.objects = [{ mesh: boxMesh(12 * k, 20 * k, 12 * k) }, { radius: 6 * k, at: [20 * k, 6 * k, 0] }];
    return space.render();
  };
  const large = picture(1),
    small = picture(0.05);
  const off = large.filter((v, i) => Math.abs(v - small[i]) > 12).length;
  assert.ok(off < large.length * 0.01, `${off} pixels differ`);
});

test('what is nearer hides what is behind it', () => {
  const near: SpaceObject = { mesh: boxMesh(30, 30, 4), at: [0, 0, 20], lit: true, shade: 1 },
    far: SpaceObject = { radius: 8, at: [0, 8, 0], lit: true, shade: 0.1 };
  for (const objects of [
    [near, far],
    [far, near],
  ])
    assert.equal(at(scene(objects), 0, 15, 22), 255);
});

test('a polished floor mirrors what stands on it, at any height', () => {
  for (const height of [0, -12]) {
    const space = scene([{ mesh: boxMesh(10, 30, 10), at: [0, height, 0], lit: true, shade: 1 }]);
    const reading = (polish: number) => {
      space.floor = { shade: 0.1, height, polish };
      space.render();
      return at(space, 0, height - 8, 5);
    };
    assert.ok(reading(0.5) > reading(0) + 40);
  }
});

test('without a floor or objects the picture is black, and a hole in the floor is too', () => {
  const space = scene([]);
  space.floor = { shade: (x) => (x > 0 ? 0.4 : 0) };
  space.render();
  assert.ok(at(space, 20, 0, 0) > 0);
  assert.equal(at(space, -20, 0, 0), 0);
  space.floor = null;
  assert.ok(space.render().every((v) => v === 0));
});

test('the camera and a lamp can look straight down', () => {
  const space = new Space(41, 41);
  space.camera.look([0, 50, 0], [0, 0, 0]);
  space.lamps = [new Lamp({ from: [0, 60, 0] })];
  space.objects = [{ mesh: boxMesh(10, 10, 10) }];
  const light = space.render();
  assert.ok(light[20 * 41 + 20] > 100);
  assert.equal(light[0], 0);
});

test('resizing keeps the framing', () => {
  const space = new Space(100, 50);
  space.camera.look([0, 0, 10], [0, 0, 0], { zoom: 2, center: [0.25, 0.5] });
  assert.deepEqual(space.camera.project(0, 0, 0).slice(0, 2), [25, 25]);
  space.resize(200, 100);
  assert.deepEqual(space.camera.project(0, 0, 0).slice(0, 2), [50, 50]);
  assert.equal(space.camera.project(0, 1, 0)[1], 50 - 20);
  assert.equal(space.light.length, 20000);
});

test('rotations turn counterclockwise and combine from right to left', () => {
  const apply = (m: readonly number[], [x, y, z]: Vector) =>
    [0, 3, 6].map((r) => m[r] * x + m[r + 1] * y + m[r + 2] * z);
  const about = { x: rotate([1, 0, 0], Math.PI / 2), z: rotate([0, 0, 5], Math.PI / 2) };
  close(apply(about.z, [1, 0, 0]), [0, 1, 0]);
  close(apply(combine(about.x, about.z), [1, 0, 0]), [0, 0, 1]);
});

const volume = ({ points: p, triangles: t }: Mesh): number => {
  let sum = 0;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3];
    sum +=
      p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) +
      p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) +
      p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return sum / 6;
};

test('meshes are closed, face outwards and have the right size', () => {
  const near = (value: number, wanted: number, name: string) =>
    assert.ok(Math.abs(value - wanted) < wanted * 0.05, `${name}: ${value}, not ${wanted}`);
  near(volume(boxMesh(2, 3, 4)), 24, 'box');
  near(volume(extrudeMesh(['##', '#.'], 2, 1)), 12, 'letter');
  const cylinder: [number, number][][] = [[[0, 0], [2, 0]], [[2, 0], [2, 5]], [[2, 5], [0, 5]]]; // prettier-ignore
  near(volume(latheMesh(cylinder, 48)), Math.PI * 4 * 5, 'cylinder');
  // a ring that leans in every direction, and one whose path starts straight up
  for (const lean of [0, 1])
    near(
      volume(
        tubeMesh(
          (t) => [10 * Math.cos(t * 2 * Math.PI), 10 * Math.sin(t * 2 * Math.PI), lean * 3 * Math.sin(t * 4 * Math.PI)],
          1,
          96,
          24,
        ),
      ),
      Math.PI * 2 * Math.PI * 10 * (lean ? 1.08 : 1),
      'ring',
    );
});

test('a tube closes without a twist', () => {
  const sides = 8,
    steps = 60,
    { points } = tubeMesh((t) => {
      const a = t * Math.PI * 2,
        r = 2 + Math.cos(3 * a);
      return [r * Math.cos(2 * a), r * Math.sin(2 * a), -Math.sin(3 * a)];
    }, 0.3, steps, sides); // prettier-ignore
  close(points.slice(0, (sides + 1) * 3), points.slice(steps * (sides + 1) * 3));
});

test('a mesh of your own is flat or smooth', () => {
  const points: Vector[] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]; // prettier-ignore
  const triangles = [0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3];
  const flat = createMesh(points, triangles),
    smooth = createMesh(points, triangles, { smooth: true });
  assert.ok(Math.abs(volume(flat) - 1 / 6) < 1e-6);
  close(flat.normals.slice(0, 3), [0, 0, -1]);
  close(smooth.normals.slice(0, 3), Array(3).fill(-Math.fround(1 / Math.sqrt(3))));
});

test('drawSpace draws a new picture, within the clip area', () => {
  const space = scene([{ mesh: boxMesh(12, 20, 12) }]),
    surface = new Surface(120, 110).setClip(0, 0, 60, 110);
  space.light.fill(0);
  surface.drawSpace(space, 10, 5);
  assert.equal(surface.getPixel(50, 60), space.light[55 * 100 + 40]);
  assert.ok(surface.getPixel(50, 60) > 0);
  assert.equal(surface.getPixel(70, 60), 0);
});

test('what is under a hole in the floor is seen through it', () => {
  const space = scene([{ radius: 6, at: [0, -10, 0], lit: true, shade: 1 }]);
  assert.ok(at(space, 0, -10, 0) < 255, 'the floor hides it');
  space.floor = { shade: () => 0, polish: 0.3 };
  space.render();
  assert.equal(at(space, 0, -10, 0), 255);
});

test('a sphere far off the centre of a wide picture is whole', () => {
  const w = 320,
    h = 100,
    space = new Space(w, h);
  space.camera.look([0, 0, 10], [0, 0, 0], { zoom: 1 });
  for (const x of [-12, 0, 12]) {
    space.objects = [{ radius: 2, at: [x, 0, 0], lit: true, shade: 1 }];
    const light = space.render();
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        // the angle between the line of sight and the centre, against that of the outline
        const u = (i + 0.5 - w / 2) / h,
          v = (j + 0.5 - h / 2) / h,
          far = Math.hypot(x, 10),
          cos = (u * x + 10) / (Math.hypot(u, v, 1) * far);
        assert.equal(light[j * w + i] > 0, cos >= Math.sqrt(1 - (2 / far) ** 2), `${x}: ${i},${j}`);
      }
  }
});

test('rows of a letter line up even if they are not as long', () => {
  assert.deepEqual(extrudeMesh(['###', '#'], 1, 1), extrudeMesh(['###', '#..'], 1, 1));
});

test('a triangle that reaches behind the camera is drawn as far as it is in front', () => {
  const space = new Space(32, 24);
  space.camera.look([0, 1, 0], [0, 1, -1], { zoom: 1 });
  // a strip of ground from behind the camera to far ahead
  space.objects = [{ mesh: createMesh([[-1, 0, 5], [1, 0, 5], [0, 0, -40]], [0, 1, 2]), lit: true, shade: 1 }]; // prettier-ignore
  const light = space.render();
  assert.equal(light[23 * 32 + 16], 255);
  assert.equal(light[16], 0);
});

test('a texture follows the faces, and a wire mesh is hollow', () => {
  const space = new Space(40, 40);
  space.camera.look([0, 1, 4], [0, 1, 0], { zoom: 1.5 });
  const mesh = boxMesh(2, 2, 2),
    // white on the left, black on the right
    texture = { width: 2, height: 1, buffer: new Uint8Array([255, 0]) };
  space.objects = [{ mesh, texture, lit: true, shade: 1 }];
  let light = space.render();
  assert.equal(light[20 * 40 + 10], 255);
  assert.equal(light[20 * 40 + 30], 0);
  space.objects = [{ mesh, wire: true, lit: true, shade: 1 }];
  light = space.render();
  // the middle of the front face has its diagonal only, the rest is see-through
  assert.equal(light[20 * 40 + 12], 0);
  assert.ok(light.some((v) => v === 255));
});

test('a sphere crossing the near plane still covers the right of the view', () => {
  const space = new Space(101, 101);
  space.objects = [{ radius: 1, at: [1.1, 0, 0], lit: true, shade: 1 }];
  const light = space.render();
  assert.equal(light[50 * 101 + 50], 0);
  assert.equal(light[50 * 101 + 90], 255);
  space.objects = [{ radius: 1, at: [0, 0, 3], lit: true }];
  assert.ok(space.render().every((v) => v === 0));
});

test('shades and normals follow depth on a slanted triangle', () => {
  const space = new Space(101, 101),
    mesh = createMesh(
      [
        [-0.25, -0.25, 0],
        [0.25, -0.25, 0],
        [0, 2.5, -9],
      ],
      [0, 1, 2],
    );
  const middle = 50 * 101 + 50;
  // Halfway on screen, but the third vertex is ten times as far away.
  mesh.shades.set([0, 0, 1]);
  space.objects = [{ mesh, lit: true, shade: 1 }];
  assert.equal(space.render()[middle], Math.floor(255 * Math.sqrt(1 / 11)));

  mesh.shades.fill(1);
  mesh.normals.set([0, 0, 1, 0, 0, 1, 0, 1, 0]);
  space.objects = [{ mesh, shade: 1 }];
  space.ambient = 1;
  const ny = 1 / Math.sqrt(101);
  assert.equal(space.render()[middle], Math.floor(255 * Math.sqrt(0.65 + 0.35 * ny)));
});
