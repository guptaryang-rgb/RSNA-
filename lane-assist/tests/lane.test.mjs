import test from 'node:test';
import assert from 'node:assert/strict';
import { LaneTracker, MountCalibrator } from '../src/lane.js';
import { W, H, camera, renderMask, seeded, crop } from './synth.mjs';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b} (±${tol})`);

/** Drive a simulated car; lane state evolves from the car's motion. */
function drive(tr, cam, lane, { secs = 2, v = 25, r = v * lane.curvature, dt = 0.05, opts = {}, gyro = true, t0 = 0, each } = {}) {
  let s = { ...lane }, out, t = t0, travelled = 0;
  for (let i = 0; i < secs / dt; i++) {
    t += dt; travelled += v * dt;
    s.offset += v * dt * s.heading; s.heading += (v * s.curvature - r) * dt;
    const o = typeof opts === 'function' ? opts(t) : opts;
    out = tr.update({ mask: renderMask(cam, s, { phase: travelled, ...o }), w: W, h: H, crop: crop(cam), cam, t, dt, speed: v, yawRate: gyro ? r : null });
    each?.(out, s, t);
  }
  return { out, truth: s, t };
}

for (const lane of [
  { offset: 0, heading: 0, curvature: 0, width: 3.66 },
  { offset: 0.5, heading: 0.01, curvature: 0, width: 3.5 },
  { offset: -0.6, heading: -0.01, curvature: 0.002, width: 3.66 },
  { offset: 0.2, heading: 0, curvature: -0.003, width: 3.3 },
]) test(`recovers a known lane ${JSON.stringify(lane)}`, () => {
  const cam = camera(), { out, truth } = drive(new LaneTracker(), cam, lane, { secs: 1, v: 15 });
  assert.ok(out.valid, out.reason);
  near(out.offset, truth.offset, 0.05, 'offset');
  near(out.heading, truth.heading, 0.006, 'heading');
  near(out.curvature, truth.curvature, 0.0005, 'curvature');
  near(out.width, truth.width, 0.08, 'width');
});

test('solid line carries a dashed line, with noise', () => {
  const { out, truth } = drive(new LaneTracker(), camera(), { offset: 0.3, heading: 0, curvature: 0.001, width: 3.66 },
    { secs: 3, opts: { dashed: true, noise: 150, rng: seeded(3) } });
  assert.ok(out.valid, out.reason);
  near(out.offset, truth.offset, 0.08); near(out.curvature, truth.curvature, 0.0005);
});

test('no lane in view is never reported as a valid lane', () => {
  const tr = new LaneTracker(), rng = seeded(5);
  drive(tr, camera(), { offset: 0, heading: 0, curvature: 0, width: 3.6 },
    { secs: 3, opts: { sides: [], noise: 300, rng }, each: o => { assert.equal(o.valid, false); assert.equal(o.offset, null); } });
});

test('goes invalid within 0.3 s of losing the lane, then recovers', () => {
  const tr = new LaneTracker(), cam = camera(), lane = { offset: 0.1, heading: 0, curvature: 0, width: 3.6 };
  let d = drive(tr, cam, lane, { secs: 1 });
  let firstInvalid = null;
  d = drive(tr, cam, lane, { secs: 1, t0: d.t, opts: { sides: [] }, each: (o, _s, t) => { if (!o.valid) firstInvalid ??= t; } });
  assert.ok(firstInvalid !== null && firstInvalid - 1 <= 0.36, `went invalid at ${firstInvalid}`);
  d = drive(tr, cam, lane, { secs: 1, t0: d.t });
  assert.ok(d.out.valid, d.out.reason);
});

test('one line alone is trusted only briefly', () => {
  const tr = new LaneTracker(), cam = camera(), lane = { offset: 0.1, heading: 0, curvature: 0, width: 3.6 };
  let d = drive(tr, cam, lane, { secs: 1 });
  d = drive(tr, cam, lane, { secs: 1, t0: d.t, opts: { sides: ['L'] } });
  assert.ok(d.out.valid, d.out.reason); near(d.out.offset, 0.1, 0.06);
  d = drive(tr, cam, lane, { secs: 1.5, t0: d.t, opts: { sides: ['L'] } });
  assert.equal(d.out.valid, false); assert.equal(d.out.reason, 'one line only');
});

test('crossing into the next lane re-centres on the new lane', () => {
  const tr = new LaneTracker(), cam = camera(), width = 3.6;
  let changes = 0, t = 0, last;
  for (let i = 0; i < 120; i++) {       // drift right across one lane; neighbour lanes are painted too
    t += 0.05;
    const shift = 3.6 * Math.min(1, i / 80), m = new Float32Array(W * H);
    for (const k of [-1, 0, 1]) renderMask(cam, { offset: shift + k * width, heading: 0.0, curvature: 0, width }).forEach((p, j) => { if (p) m[j] = 1; });
    last = tr.update({ mask: m, w: W, h: H, crop: crop(cam), cam, t, dt: 0.05, speed: 25, yawRate: 0 });
    if (last.laneChange) changes++;
  }
  assert.equal(changes, 1); assert.ok(last.valid, last.reason); near(last.offset, 0, 0.08);
});

test('learns an unknown phone pitch and yaw from straight driving', () => {
  const truth = camera({ pitchDeg: 4, yawDeg: 2 }), cal = new MountCalibrator();
  let guess = camera({ pitchDeg: 0, yawDeg: 0 });
  const tr = new LaneTracker(), rng = seeded(9);
  let t = 0;
  for (let i = 0; i < 500; i++) {
    t += 0.05;
    const mask = renderMask(truth, { offset: 0.2, heading: 0.004 * Math.sin(i / 20), curvature: 0, width: 3.6 }, { dashed: true, phase: i, noise: 80, rng });
    const c = crop(truth);
    const lane = tr.update({ mask, w: W, h: H, crop: c, cam: guess, t, dt: 0.05, speed: 25, yawRate: 0 });
    const upd = cal.update({ mask, w: W, h: H, crop: c, cam: guess, lane, speed: 25, yawRate: 0 });
    if (upd) { guess = guess.with(upd); if (upd.restart) tr.reset(); }
  }
  assert.ok(cal.ready, `calibration at ${cal.progress}`);
  near(guess.pitchDeg, 4, 0.15, 'pitch'); near(guess.yawDeg, 2, 0.25, 'yaw');
});
