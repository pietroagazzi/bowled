import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askTilt } from '../site/ball/tilt.ts';
import { EDGE, Lane, PIT } from '../site/game/lane.ts';

test('a throw ends, and a ball in the gutter hits nothing', () => {
  const lane = new Lane(140);
  lane.throw(200, -150);
  let steps = 0;
  while (!lane.step(1 / 60)) assert.ok(++steps < 600);
  assert.equal(lane.gutter, true);
  assert.equal(lane.pins.filter((pin) => pin.down).length, 0);
});

test('a pin that is only brushed neither moves nor holds up the game', () => {
  const lane = new Lane(140),
    // the last one on the right, with nothing behind it
    pin = lane.pins[3],
    { x, y } = pin;
  Object.assign(lane.ball, { x: x + 9.4, y: y + 5 });
  lane.throw(0, -150);
  let steps = 0;
  while (!lane.step(1 / 60)) assert.ok(++steps < 60);
  assert.deepEqual([pin.x, pin.y, pin.vx, pin.vy, pin.down], [x, y, 0, 0, false]);
});

test('what goes past the end of the lane falls into the pit', () => {
  const lane = new Lane(140);
  lane.throw(0, -250);
  let steps = 0;
  while (!lane.step(1 / 60)) assert.ok(++steps < 600);
  assert.equal(lane.ball.h, -PIT);
  assert.ok(lane.ball.y < EDGE);
  for (const pin of lane.pins) assert.ok(pin.y >= EDGE || pin.h < 0, 'no pin hangs in the air over the pit');
});

test('letting go of the ball works where the browser has no orientation event', () => {
  assert.equal(globalThis.DeviceOrientationEvent, undefined);
  assert.doesNotThrow(askTilt);
});
