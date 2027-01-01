import test from 'node:test';
import assert from 'node:assert/strict';
import { Camera } from '../src/geometry.js';
import { camera } from './synth.mjs';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b} (±${tol})`);

test('project and unproject are inverses, with pitch, yaw, roll and mount offset', () => {
  const cam = camera({ pitchDeg: 3, yawDeg: 2, rollDeg: -2.5, lateralM: 0.2 });
  for (const [x, y] of [[6, 1.8], [6, -1.8], [25, 3], [50, -4]]) {
    const p = cam.project(x, y), g = cam.ground(p.u, p.v);
    near(g.x, x, 1e-6); near(g.y, y, 1e-6);
  }
});

test('a level, centred camera puts a point on the left at the left of the image', () => {
  const cam = camera({ pitchDeg: 0, yawDeg: 0 });
  assert.ok(cam.project(10, 2).u < cam.w / 2);
  near(cam.ground(cam.w / 2, cam.h / 2 + 100).x, 1.3 * cam.f / 100, 1e-6);
});

test('pixels above the horizon have no ground point', () => {
  const cam = camera({ pitchDeg: 2, yawDeg: 0 });
  assert.equal(cam.ground(640, 10), null);
});

test('vanishing point gives back pitch and yaw, including with roll', () => {
  const truth = camera({ pitchDeg: 2.2, yawDeg: -1.7, rollDeg: 1.5 });
  const a = truth.project(1e6, 0);
  const r = truth.anglesFromVanishingPoint(a.u, a.v);
  near(r.pitchDeg, 2.2, 0.01); near(r.yawDeg, -1.7, 0.01);
});

test('crop keeps the horizon in frame and stays inside the image', () => {
  for (const pitchDeg of [-8, -2, 0, 4, 12]) {
    const cam = camera({ pitchDeg }), c = cam.cropFor(2.5);
    assert.ok(c.top >= 0 && c.top + c.height <= cam.h + 1e-6);
    if (Math.abs(pitchDeg) < 5) assert.ok(cam.project(1e5, 0).v > c.top);
  }
});

test('field of view from a tape-measure check', () => near(Camera.hfovFromTape(1.274, 1.0), 65, 0.05));
