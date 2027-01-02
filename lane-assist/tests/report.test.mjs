import test from 'node:test';
import assert from 'node:assert/strict';
import { Session, GATES } from '../src/report.js';
import { wheelAngleFor } from '../src/steering.js';
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b} (±${tol})`);

/** A healthy winding drive; `fn` edits each row to break it in one specific way. */
function session({ secs = 720, fps = 20, fn = r => r } = {}) {
  const s = new Session({ heightM: 1.3 });
  for (let i = 0; i < secs * fps; i++) {
    const t = i / fps, k = 0.0012 * Math.sin(t / 9), v = 28, a = wheelAngleFor(k, v);
    const r = fn({ t, dt: 1 / fps, latencyMs: 60, speed: v, yawRate: k * v, calibrated: true, valid: true, reason: '', offset: 0.1, heading: 0, curvature: k, width: 3.66, request: a, limited: a, hit: [], lead: null }, i);
    if (r) s.push(r);
  }
  return s;
}
const gate = (s, id) => s.summary().gates.find(g => g.id === id);

test('a healthy drive passes every gate', () => {
  const bad = session().summary().gates.filter(g => g.status !== 'pass');
  assert.deepEqual(bad.map(g => [g.id, g.value, g.status]), []);
});
const breaks = {
  fps: [{ fps: 9 }], gap: [{ fn: (r, i) => (i > 4000 && i < 4020 ? null : r) }], latency: [{ fn: (r, i) => ({ ...r, latencyMs: i % 10 ? 60 : 300 }) }],
  valid: [{ fn: (r, i) => (i % 10 === 0 ? { ...r, valid: false, offset: null, curvature: null, width: null, request: null } : r) }],
  dropout: [{ fn: (r, i) => (i > 5000 && i < 5060 ? { ...r, valid: false, offset: null, curvature: null, width: null, request: null } : r) }],
  width: [{ fn: r => ({ ...r, width: 4.2 }) }],
  offsetJitter: [{ fn: (r, i) => ({ ...r, offset: 0.1 + (i % 2 ? 0.1 : -0.1) }) }],
  steerJitter: [{ fn: (r, i) => ({ ...r, request: r.request + (i % 2 ? 2 : -2) }) }],
  curveSlope: [{ fn: r => ({ ...r, curvature: r.curvature * 0.6 }) }],
  driverDiff: [{ fn: r => ({ ...r, request: r.request + 9 }) }],
};
for (const [id, [o]] of Object.entries(breaks)) test(`gate "${id}" fails when it should`, () => assert.equal(gate(session(o), id).status, 'fail'));
test('a wrong-lane mark fails the drive', () => { const s = session(); s.mark(100, 'wrong'); assert.equal(gate(s, 'wrong').status, 'fail'); });
test('thermal slowdown is caught by the slowest minute even if the median is fine', () => {
  const s = new Session({}); let t = 0;
  while (t < 720) { const fps = t > 640 ? 8 : 22; t += 1 / fps; s.push({ t, dt: 1 / fps, latencyMs: 60, speed: 28, yawRate: 0, calibrated: true, valid: true, offset: 0, curvature: 0, width: 3.6, request: 0, limited: 0, hit: [] }); }
  assert.equal(gate(s, 'fps').status, 'fail');
});
test('too little data is "need data", never a pass', () => {
  for (const g of session({ secs: 60 }).summary().gates) assert.notEqual(g.status, 'pass', g.id);
  assert.equal(new Session({}).summary().gates.length, GATES.length);
});
test('a drive with no curves cannot pass the curve gate', () => assert.equal(gate(session({ fn: r => ({ ...r, yawRate: 0, curvature: 0, request: 0 }) }), 'curveSlope').status, 'need data'));
test('uncalibrated and slow rows do not count toward the gates', () => assert.equal(session({ fn: r => ({ ...r, calibrated: false }) }).summary().minutes, 0));
test('csv has a header and one line per frame, blanks for missing', () => {
  const s = session({ secs: 1 }); s.push({ t: 1.05, dt: 0.05, valid: false, reason: 'no lane', request: null, hit: [] });
  const l = s.csv().trim().split('\n'); assert.equal(l.length, 22);
  assert.equal(l.at(-1).split(',').length, l[0].split(',').length); assert.match(l.at(-1), /,no lane,/); assert.doesNotMatch(l.at(-1), /null|undefined|NaN/);
});
test('the parked heat test can pass the phone-speed gates, and only those', () => {
  const g = session({ fn: r => ({ ...r, speed: null, yawRate: 0, calibrated: false, valid: false, offset: null, curvature: null, width: null, request: null }) }).summary().gates;
  assert.deepEqual(g.filter(x => x.status === 'pass').map(x => x.id), ['fps', 'gap', 'latency']);
  assert.ok(g.every(x => x.status !== 'fail'));
});
