import test from 'node:test';
import assert from 'node:assert/strict';
import { Pipeline } from '../src/pipeline.js';
import { W, H, camera, renderMask, seeded } from './synth.mjs';

/** Closed-form drive down a winding road with the phone aimed somewhere the app doesn't know. */
function drive(p, truth, { secs, v = 27, dt = 0.06, lostFrom = 1e9 }) {
  const rng = seeded(7), out = []; let s = { offset: 0.2, heading: 0, curvature: 0, width: 3.66 };
  for (let t = dt, d = 0; t < secs; t += dt) {
    d += v * dt;
    const k = t < 30 ? 0 : 0.0012 * Math.sin((t - 30) / 6), r = v * (k + 0.004 * s.offset * 0.2 + 0.03 * s.heading);   // mild human steering
    s = { ...s, offset: s.offset + v * dt * s.heading, heading: s.heading + (v * k - r) * dt, curvature: k };
    const crop = p.cropFor(W, H);
    const c2 = Object.assign(Object.create(Object.getPrototypeOf(truth)), truth, { cropFor: () => crop });
    const mask = renderMask(c2, s, { dashed: true, phase: d, noise: 60, rng, sides: t > lostFrom ? [] : ['L', 'R'] });
    out.push({ ...p.step({ mask, heads: null, w: W, h: H, crop, t, dt, speed: v, yawRate: r, latencyMs: 50 }), truth: s });
  }
  return out;
}
const mount = { hfovDeg: 65, heightM: 1.3, rollDeg: 0, lateralM: 0 };

test('cold start: calibrates itself, then follows a winding road', () => {
  const p = new Pipeline({ mount, aspect: 9 / 16 }), out = drive(p, camera({ pitchDeg: 3.3, yawDeg: -2.1 }), { secs: 90 });
  for (const r of out) if (!r.calibrated) { assert.equal(r.request, null); assert.equal(r.limited, null); }
  assert.ok(out.some(r => r.valid && r.reason === 'learning phone angle'));
  const late = out.filter(r => r.t > 35);
  assert.ok(out[0].calibrated === false && late.every(r => r.calibrated));
  assert.ok(late.filter(r => r.valid).length / late.length > 0.99);
  const err = late.filter(r => r.valid).map(r => Math.abs(r.offset - r.truth.offset)).sort((a, b) => a - b);
  assert.ok(err[Math.floor(err.length * 0.95)] < 0.12, `95th pct offset error ${err[Math.floor(err.length * 0.95)]}`);
  const m = p.session.summary();
  assert.ok(m.curveSlope > 0.85 && m.curveSlope < 1.15, `curve slope ${m.curveSlope}`);
  assert.ok(m.driverDiffP95 < 6, `driver diff ${m.driverDiffP95}`);
});
test('no lane: no request and no limited request either', () => {
  const p = new Pipeline({ mount, aspect: 9 / 16 }), out = drive(p, camera({ pitchDeg: 2 }), { secs: 30, lostFrom: 25 }).filter(r => r.t > 25.5);
  assert.ok(out.length > 50);
  for (const r of out) { assert.equal(r.request, null); assert.equal(r.limited, null); assert.ok(r.reason); }
});
test('a replay never earns a pass', () => assert.match(new Pipeline({ mount, aspect: 9 / 16, info: { replay: true } }).session.summary().verdict, /REPLAY/));
