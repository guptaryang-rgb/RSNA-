// Draws a lane with a known answer into a fake network mask, so the estimator can be graded.
import { Camera } from '../src/geometry.js';

export const W = 480, H = 192;
export const CAM = { hfovDeg: 65, heightM: 1.3, pitchDeg: 1.5, yawDeg: -1, rollDeg: 0, lateralM: 0, aspect: 9 / 16 };

export function crop(cam) { return cam.cropFor(W / H); }

/** lane: {offset, heading, curvature, width}; offset = lane centre relative to the car, + left */
export function renderMask(cam, lane, { dashed = false, phase = 0, sides = ['L', 'R'], noise = 0, rng = Math.random, paint = 0.14 } = {}) {
  const m = new Float32Array(W * H), c = crop(cam), s = W / cam.w;
  for (const side of sides) {
    const y0 = lane.offset + (side === 'L' ? 1 : -1) * lane.width / 2;
    for (let x = 2.5; x < 70; x += 0.05) {
      if (dashed && side === 'R' && (x + phase) % 12 > 3.5) continue;
      const y = y0 + lane.heading * x + 0.5 * lane.curvature * x * x;
      const a = cam.project(x, y + paint / 2), b = cam.project(x, y - paint / 2);
      const row = Math.round((a.v - c.top) * s);
      if (row < 0 || row >= H) continue;
      const lo = Math.min(a.u, b.u) * s, hi = Math.max(a.u, b.u) * s;
      for (let i = Math.max(0, Math.floor(lo)); i <= Math.min(W - 1, Math.ceil(hi)); i++) m[row * W + i] = 1;
    }
  }
  for (let k = 0; k < noise; k++) m[Math.floor(rng() * W * H)] = 1;
  return m;
}

export function seeded(seed = 1) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
export const camera = (over = {}) => new Camera({ ...CAM, ...over });
