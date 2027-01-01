import test from 'node:test';
import assert from 'node:assert/strict';
import { MotionSensor, mountAngles } from '../src/motion.js';
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b} (±${tol})`);
const ev = (g, r) => ({ accelerationIncludingGravity: { x: g[0], y: g[1], z: g[2] }, rotationRate: { alpha: r[0], beta: r[1], gamma: r[2] } });

test('turning left reads positive in every mounting, iOS sign convention', () => {
  // iOS reports gravity (pointing down). Landscape, top of phone to the left: world up = +x device.
  for (const up of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0.96, 0, 0.28]]) {
    const m = new MotionSensor({ ios: true });
    for (let i = 0; i < 50; i++) m.handle(ev(up.map(c => -9.81 * c), up.map(c => 10 * c)), i * 0.016);
    near(m.yawRate * 180 / Math.PI, 10, 0.05);
  }
});
test('W3C sign convention (Android, desktop) gives the same answer', () => {
  const m = new MotionSensor({ ios: false });
  for (let i = 0; i < 50; i++) m.handle(ev([9.81, 0, 0], [10, 0, 0]), i * 0.016);
  near(m.yawRate * 180 / Math.PI, 10, 0.05);
});
test('tilting the phone up and down is not read as turning', () => {
  const m = new MotionSensor({ ios: true });
  for (let i = 0; i < 50; i++) m.handle(ev([-9.81, 0, 0], [0, 30, 0]), i * 0.016);
  near(m.yawRate, 0, 1e-6);
});
test('roll and pitch of a landscape phone', () => {
  const d = Math.PI / 180;
  let a = mountAngles([1, 0, 0], 90); near(a.rollDeg, 0, 1e-9); near(a.pitchDeg, 0, 1e-9);
  // nose down 5 deg: back of phone (-z) points below horizontal, so screen (+z) tips up
  a = mountAngles([Math.cos(5 * d), 0, Math.sin(5 * d)], 90); near(a.pitchDeg, 5, 1e-6);
  a = mountAngles([-Math.cos(5 * d), 0, Math.sin(5 * d)], 270); near(a.pitchDeg, 5, 1e-6);
  // world up leaning toward image-right (device -y at 90)
  a = mountAngles([Math.cos(3 * d), -Math.sin(3 * d), 0], 90); near(a.rollDeg, 3, 1e-6);
});
test('no data means null, not zero', () => assert.equal(new MotionSensor({ ios: true }).read(1), null));
test('stale data means null', () => {
  const m = new MotionSensor({ ios: true }); m.handle(ev([-9.81, 0, 0], [5, 0, 0]), 1);
  assert.notEqual(m.read(1.1), null); assert.equal(m.read(2), null);
});
