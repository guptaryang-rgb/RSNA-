import test from 'node:test';
import assert from 'node:assert/strict';
import { encode, MotorLink, RELEASE, SERVICE, ANGLE } from '../src/link.js';
import fs from 'node:fs';
const num = v => v.getInt16(0, true);

test('angles go out in tenths of a degree, clamped short of the stops', () => {
  assert.equal(num(encode(5.24)), 52); assert.equal(num(encode(-5.24)), -52);
  assert.equal(num(encode(5, 3)), 150); assert.equal(num(encode(500)), 340); assert.equal(num(encode(-500, 3)), -340);
});
test('no lane is sent as "let go", never as an angle', () => { for (const x of [null, undefined, NaN]) assert.equal(num(encode(x, 3)), RELEASE); });

function fake() {
  const sent = [], gone = []; let hold = null;
  const ch = { writeValueWithoutResponse: d => { sent.push(num(d)); return hold ?? Promise.resolve(); } };
  const device = { addEventListener: (_n, f) => gone.push(f), gatt: { connect: async () => ({ getPrimaryService: async s => (assert.equal(s, SERVICE), { getCharacteristic: async c => (assert.equal(c, ANGLE), ch) }) }), disconnect() { gone.forEach(f => f()); } } };
  return { sent, bt: { requestDevice: async () => device }, device, stall: p => { hold = p; } };
}
test('connects, sends, and drops stale angles instead of queueing them', async () => {
  const f = fake(), states = [], l = new MotorLink({ bluetooth: f.bt, onChange: s => states.push(s) });
  assert.equal(await l.send(1), false);
  await l.connect(); assert.deepEqual(states, ['connecting', 'on']);
  let done; f.stall(new Promise(r => { done = r; }));
  const first = l.send(1); assert.equal(await l.send(2), false); done(); assert.equal(await first, true);
  f.stall(null); await l.send(3); assert.deepEqual(f.sent, [10, 30]);
  await l.close(); assert.equal(f.sent.at(-1), RELEASE); assert.equal(l.state, 'off');
});
test('no Bluetooth gives a message that says what to do', () => assert.rejects(new MotorLink({ bluetooth: null }).connect(), /Bluefy/));
test('the ESP32 program uses the same ids, limits and release code', () => {
  const s = fs.readFileSync(new URL('../demo/esp32_lane_demo/esp32_lane_demo.ino', import.meta.url), 'utf8');
  for (const x of [SERVICE, ANGLE, `RELEASE = ${RELEASE}`, 'MAX_WHEEL  = 34']) assert.ok(s.includes(x), x);
});
