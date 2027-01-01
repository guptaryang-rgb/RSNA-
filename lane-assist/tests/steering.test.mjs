import test from 'node:test';
import assert from 'node:assert/strict';
import { VEHICLE, requestSteering, wheelAngleFor, Limiter } from '../src/steering.js';
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b} (±${tol})`);
const lane = (o = 0, h = 0, k = 0) => ({ valid: true, offset: o, heading: h, curvature: k });

test('centred on a straight road asks for nothing', () => near(requestSteering(lane(), 25).angleDeg, 0, 1e-9));
test('lane centre to the left asks for left (positive)', () => assert.ok(requestSteering(lane(0.5), 25).angleDeg > 0));
test('lane heading right asks for right', () => assert.ok(requestSteering(lane(0, -0.02), 25).angleDeg < 0));
test('perfectly tracking a curve asks for exactly the curve', () => {
  // rear axle on the centreline of a 500 m left curve, camera `camToRearAxleM` ahead of it
  const k = 1 / 500, d = VEHICLE.camToRearAxleM;
  near(requestSteering(lane(k * d * d / 2, k * d, k), 25).curvature, k, k * 0.03);
});
test('wheel angle matches the bicycle model by hand', () => {
  // 16 * (2.819 + 0.0045*20^2) * 0.002 rad = 8.47 deg
  near(wheelAngleFor(0.002, 20), 8.47, 0.01);
});
test('an invalid lane or unknown/low speed gives no request, not zero', () => {
  for (const r of [requestSteering({ valid: false }, 25), requestSteering(lane(), null), requestSteering(lane(), 2)])
    { assert.equal(r.angleDeg, null); assert.ok(r.reason); }
});
test('limiter: rate, angle and lateral acceleration', () => {
  const l = new Limiter();
  near(l.apply(0, 15, 0.05).angleDeg, 0, 1e-9);
  let o = l.apply(20, 15, 0.05); near(o.angleDeg, 2, 1e-9); assert.ok(o.hit.includes('rate'));
  for (let i = 0; i < 100; i++) o = l.apply(500, 8, 0.05);
  near(o.angleDeg, 30, 1e-9); assert.ok(o.hit.includes('angle'));
  for (let i = 0; i < 100; i++) o = l.apply(500, 30, 0.05);
  near(o.angleDeg, wheelAngleFor(2 / 900, 30), 1e-6); assert.ok(o.hit.includes('lateral'));
});
test('limiter: first request after a dropout starts from the driver, not from the old value', () => {
  const l = new Limiter();
  for (let i = 0; i < 20; i++) l.apply(8, 15, 0.05);
  assert.equal(l.apply(null, 15, 0.05).angleDeg, null);
  near(l.apply(0, 15, 0.05, 1).angleDeg, 0, 1e-9);
});
test('limiter rejects garbage', () => { for (const x of [NaN, Infinity, undefined]) assert.equal(new Limiter().apply(x, 15, 0.05).angleDeg, null); });
