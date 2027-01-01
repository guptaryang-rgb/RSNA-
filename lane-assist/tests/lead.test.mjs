import test from 'node:test';
import assert from 'node:assert/strict';
import { decode, nms, pickLead, LeadTracker, ANCHORS, STRIDES } from '../src/lead.js';
import { camera, crop, W, H } from './synth.mjs';
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b} (±${tol})`);
const logit = p => Math.log(p / (1 - p));

function heads(boxes) {  // boxes in network pixels {cx, cy, level, anchor}
  return STRIDES.map((s, l) => {
    const gw = W / s, gh = H / s, d = new Float32Array(gw * gh * 18).fill(-8);
    for (const b of boxes.filter(b => b.level === l)) {
      const gx = Math.floor(b.cx / s), gy = Math.floor(b.cy / s), o = (gy * gw + gx) * 18 + b.anchor * 6;
      d[o] = logit((b.cx / s - gx + 0.5) / 2); d[o + 1] = logit((b.cy / s - gy + 0.5) / 2);
      d[o + 2] = d[o + 3] = 0;                 // sigmoid 0.5 -> exactly the anchor size
      d[o + 4] = d[o + 5] = 5;
    }
    return d;
  });
}
test('decodes a box to the right place and size', () => {
  const [b] = decode(heads([{ cx: 200, cy: 100, level: 1, anchor: 2 }]), W, H);
  near(b.cx, 200, 0.01); near(b.cy, 100, 0.01); near(b.w, ANCHORS[1][2][0], 0.01); assert.ok(b.score > 0.9);
});
test('overlapping boxes collapse to the best one', () => {
  const a = { cx: 50, cy: 50, w: 20, h: 20, score: 0.9 };
  assert.deepEqual(nms([{ ...a, cx: 52, score: 0.6 }, a, { ...a, cx: 200, score: 0.5 }]).map(b => b.score), [0.9, 0.5]);
});
const boxAt = (cam, x, y) => { const c = crop(cam), s = W / cam.w, p = cam.project(x, y), w = 1.8 * cam.f / x * s; return { cx: p.u * s, cy: (p.v - c.top) * s - w * 0.4, w, h: w * 0.8, score: 0.8 }; };
test('picks the nearest car in our lane, ignores the next lane, follows the curve', () => {
  const cam = camera(), lane = { valid: true, offset: 0, heading: 0, curvature: 0, width: 3.6 };
  const cars = [boxAt(cam, 40, 0), boxAt(cam, 25, 0.3), boxAt(cam, 15, 3.6)];
  near(pickLead(cars, { cam, crop: crop(cam), w: W, lane }).distance, 25, 0.5);
  const bend = { ...lane, curvature: 0.008 };                   // at 30 m the lane is 3.6 m to the left
  near(pickLead([boxAt(cam, 30, 3.6)], { cam, crop: crop(cam), w: W, lane: bend }).distance, 30, 0.5);
  assert.equal(pickLead([boxAt(cam, 30, 0)], { cam, crop: crop(cam), w: W, lane: bend }), null);
});
test('a horizon error does not throw a far car\'s distance off', () => {
  const truth = camera({ pitchDeg: 1.5 }), c = crop(truth);
  const box = boxAt(truth, 60, 0), off = truth.with({ pitchDeg: 0.6 });   // road is really 0.9 deg steeper
  near(pickLead([box], { cam: off, crop: c, w: W, lane: null })?.distance, 60, 6);
});
test('track survives a brief miss, then drops', () => {
  const t = new LeadTracker(), d = { distance: 30, box: {} };
  t.update(d, 0); assert.ok(t.update(null, 0.3)); assert.equal(t.update(null, 1.2), null);
});
