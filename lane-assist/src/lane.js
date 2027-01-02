// Network lane mask -> lane state {offset, heading, curvature, width}, in the car frame
// (x forward, y left). offset = where the lane CENTRE is relative to the car: + means the centre is
// to our left, i.e. the car sits right of centre.

const MIN_X = 3, MAX_X = 50, MASK_ON = 0.3;
const MIN_ROWS = 8, MIN_EXTENT_M = 5;
export const LIMITS = { minWidth: 2.5, maxWidth: 4.6, maxAgeS: 0.3, maxOneSideS: 2, acquireFrames: 3 };

/** One point per painted run per mask row, in frame pixels. */
export function maskPoints(mask, w, h, crop, frameW) {
  const s = frameW / w, pts = [];
  for (let j = h - 1; j >= 0; j--) {
    const row = j * w;
    for (let i = 0; i < w; i++) {
      if (mask[row + i] <= MASK_ON) continue;
      let sum = 0, mom = 0, n = 0;
      for (; i < w && mask[row + i] > MASK_ON; i++, n++) { sum += mask[row + i]; mom += mask[row + i] * i; }
      if (n > 1) pts.push({ u: (mom / sum + 0.5) * s, v: crop.top + (j + 0.5) * s, n: n * s });
    }
  }
  return pts;
}

/** Keep points that land on the road and are thin enough to be paint. */
export function toGround(pts, cam) {
  const out = [];
  for (const p of pts) {
    const g = cam.ground(p.u, p.v);
    if (!g || g.x < MIN_X || g.x > MAX_X || Math.abs(g.y) > 9) continue;
    if (p.n > 20 && p.n * g.x / cam.f > 0.8) continue;   // too wide to be a line
    out.push({ x: g.x, y: g.y, u: p.u, v: p.v });
  }
  return out;
}

const PSI = []; for (let i = -6; i <= 6; i++) PSI.push(i * 0.02);
const KAPPA = [0, 0.001, -0.001, 0.003, -0.003, 0.006, -0.006, 0.012, -0.012];
const BIN = 0.15, NB = 80, hist = new Float32Array(NB);

/** Search from scratch for two parallel lines about a lane apart, one on each side of the car. */
export function searchPair(pts, { kappas = KAPPA } = {}) {
  let best = null;
  const near = pts.filter(p => p.x < 32);
  if (near.length < 2 * MIN_ROWS) return null;
  for (const k of kappas) for (const psi of PSI) {
    hist.fill(0);
    for (const p of near) {
      const b = Math.floor((p.y - psi * p.x - 0.5 * k * p.x * p.x) / BIN + NB / 2);
      if (b >= 0 && b < NB) hist[b]++;
    }
    const at = b => hist[b] + (hist[b + 1] ?? 0);
    for (let l = NB / 2 + 2; l < NB / 2 + 30; l++) {
      if (at(l) < MIN_ROWS) continue;
      for (let r = l - 29; r <= l - 18 && r < NB / 2 - 2; r++) {
        if (at(r) < MIN_ROWS) continue;
        const width = (l - r) * BIN;
        const score = (at(l) + at(r)) * (1 - 0.15 * Math.abs(width - 3.6)) - near.length * (Math.abs(k) * 4 + Math.abs(psi) * 0.3);
        if (!best || score > best.score) best = { score, psi, kappa: k, cL: (l + 1 - NB / 2) * BIN, cR: (r + 1 - NB / 2) * BIN };
      }
    }
  }
  return best;
}

// --- small linear algebra -------------------------------------------------------------------------
function invert(A) {
  const n = A.length, M = A.map((r, i) => [...r, ...r.map((_, j) => +(i === j))]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-14) return null;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c]; for (let j = c; j < 2 * n; j++) M[c][j] /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; if (f) for (let j = c; j < 2 * n; j++) M[r][j] -= f * M[c][j]; }
  }
  return M.map(r => r.slice(n));
}
const mul = (A, B) => A.map(r => B[0].map((_, j) => r.reduce((s, a, k) => s + a * B[k][j], 0)));
const tr = A => A[0].map((_, j) => A.map(r => r[j]));
const add = (A, B) => A.map((r, i) => r.map((a, j) => a + B[i][j]));
const diag = d => d.map((a, i) => d.map((_, j) => (i === j ? a : 0)));

/** Fit both lines together: y = c_side + psi x + kappa x²/2, sharing psi and kappa. */
function fitLanes(L, R, width) {
  const useL = L.length > 0, useR = R.length > 0;
  // unknowns: [centre, halfWidth, psi, kappa]; half-width is pinned when only one side is seen
  const hwVar = useL && useR ? 0.6 ** 2 : 0.05 ** 2;
  let p = null, C = null;
  for (let it = 0; it < 4; it++) {
    const A = diag([1e-6, 1 / hwVar, 1 / 0.2 ** 2, 1 / 0.03 ** 2]), b = [0, width / 2 / hwVar, 0, 0];
    for (const [pts, s] of [[L, 1], [R, -1]]) for (const q of pts) {
      const j = [1, s, q.x, 0.5 * q.x * q.x], sig = 0.04 + 0.005 * q.x;
      let w = 1 / (sig * sig);
      if (p) { const e = Math.abs(q.y - j.reduce((a, c, i) => a + c * p[i], 0)) / sig; if (e > 1.5) w *= 1.5 / e; if (e > 6) w = 0; }
      for (let r = 0; r < 4; r++) { b[r] += w * j[r] * q.y; for (let c = 0; c < 4; c++) A[r][c] += w * j[r] * j[c]; }
    }
    C = invert(A); if (!C) return null;
    p = C.map(r => r.reduce((s, a, i) => s + a * b[i], 0));
  }
  // neighbouring rows share their errors, so the real uncertainty is well above the textbook one
  const idx = [0, 2, 3], floor = [0.02 ** 2, 0.003 ** 2, 1e-4 ** 2];
  const cov = idx.map((i, a) => idx.map((j, c) => 8 * C[i][j] + (a === c ? floor[a] : 0)));
  return { z: [p[0], p[2], p[3]], cov, width: 2 * p[1] };
}

export class LaneTracker {
  constructor() { this.reset(); }
  reset() { this.x = null; this.P = null; this.width = 3.6; this.hits = 0; this.lastGood = -1e9; this.lastBoth = -1e9; this.rejects = 0; this.doubt = 0; this.frame = 0; }

  #start(pair, t) {
    this.x = [(pair.cL + pair.cR) / 2, pair.psi, pair.kappa];
    this.P = diag([0.2 ** 2, 0.03 ** 2, 0.003 ** 2]);
    this.width = Math.max(2.8, Math.min(4.2, pair.cL - pair.cR));
    this.hits = 0; this.rejects = 0; this.doubt = 0; this.lastGood = t; this.lastBoth = t;
  }

  #predict(dt, v, r) {
    const d = (v ?? 15) * dt, known = v != null && r != null, turn = r != null ? r * dt : d * this.x[2];
    const [o, h, k] = this.x;
    this.x = [o + d * h + 0.5 * d * d * k, h + d * k - turn, k];
    const F = [[1, d, d * d / 2], [0, 1, d], [0, 0, 1]];
    this.P = add(mul(mul(F, this.P), tr(F)), diag([0.15 ** 2 * dt, (known ? 0.015 : 0.05) ** 2 * dt, 0.0015 ** 2 * dt]));
  }

  #correct(m) {
    const S = add(this.P, m.cov), Si = invert(S); if (!Si) return false;
    const y = m.z.map((z, i) => z - this.x[i]);
    const d2 = y.reduce((s, a, i) => s + a * y.reduce((q, b, j) => q + Si[i][j] * b, 0), 0);
    if (!(d2 < 30)) return false;
    const K = mul(this.P, Si);
    this.x = this.x.map((a, i) => a + K[i].reduce((s, k, j) => s + k * y[j], 0));
    this.P = mul(add(diag([1, 1, 1]), K.map(r => r.map(a => -a))), this.P);
    return true;
  }

  /** speed m/s or null, yawRate rad/s (+ left) or null, t and dt in seconds */
  update({ mask, w, h, crop, cam, t, dt, speed, yawRate }) {
    const pts = toGround(maskPoints(mask, w, h, crop, cam.w), cam);
    const out = { valid: false, reason: 'no lane', offset: null, heading: null, curvature: null, width: null,
      raw: null, left: false, right: false, laneChange: false, points: pts, inL: [], inR: [] };
    this.frame++;
    if (this.x && t - this.lastGood > 1) this.reset();
    if (!this.x) {
      const pair = searchPair(pts);
      if (!pair) return out;
      this.#start(pair, t);
    } else this.#predict(Math.min(dt, 0.5), speed, yawRate);

    const [o, psi, k] = this.x, hw = this.width / 2, L = [], R = [];
    for (const p of pts) {
      const e = p.y - (o + psi * p.x + 0.5 * k * p.x * p.x), gate = 0.45 + 0.015 * p.x;
      if (Math.abs(e - hw) < gate) L.push(p); else if (Math.abs(e + hw) < gate) R.push(p);
    }
    const seen = a => { if (a.length < MIN_ROWS) return false; let lo = 1e9, hi = -1e9; for (const p of a) { lo = Math.min(lo, p.x); hi = Math.max(hi, p.x); } return hi - lo >= MIN_EXTENT_M && lo < 25; };
    out.left = seen(L); out.right = seen(R);
    out.inL = out.left ? L : []; out.inR = out.right ? R : [];

    if (out.left || out.right) {
      const m = fitLanes(out.inL, out.inR, this.width);
      if (m) {
        out.raw = { offset: m.z[0], heading: m.z[1], curvature: m.z[2] };
        if (this.#correct(m)) {
          this.hits++; this.rejects = 0; this.lastGood = t;
          if (out.left && out.right) { this.lastBoth = t; this.width += (m.width - this.width) * Math.min(1, dt / (this.hits < 20 ? 0.2 : 2)); }
        } else if (++this.rejects > 5) { this.reset(); out.reason = 'jumped'; return out; }
      }
    }

    // Second opinion: search from scratch now and then. If it keeps landing elsewhere, start over.
    if (this.frame % 5 === 0) {
      const p = searchPair(pts), mine = L.length + R.length;
      if (p && p.score > 1.2 * mine && Math.abs((p.cL + p.cR) / 2 - this.x[0]) > 0.6) { if (++this.doubt >= 3) { this.reset(); out.reason = 'conflicting lines'; return out; } }
      else this.doubt = 0;
    }

    // Crossed a line: the lane we are now in is the neighbour.
    if (Math.abs(this.x[0]) > this.width / 2 + 0.1) { this.x[0] -= Math.sign(this.x[0]) * this.width; out.laneChange = true; }

    const age = t - this.lastGood;
    out.reason = this.hits < LIMITS.acquireFrames ? 'acquiring'
      : age > LIMITS.maxAgeS ? 'lane lost'
      : t - this.lastBoth > LIMITS.maxOneSideS ? 'one line only'
      : this.width < LIMITS.minWidth || this.width > LIMITS.maxWidth ? 'odd lane width' : '';
    out.valid = !out.reason;
    if (out.valid) { [out.offset, out.heading, out.curvature] = this.x; out.width = this.width; }
    return out;
  }
}

const median = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const spread = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length * 0.75)] - s[Math.floor(s.length * 0.25)]; };

/**
 * Learns how the phone is aimed. First a coarse search over pitch (lane lines are only parallel on
 * the road when pitch is right), then averaging the vanishing point while driving straight.
 */
export class MountCalibrator {
  constructor({ coarse = true, need = 200 } = {}) { this.need = need; this.stage = coarse ? 'coarse' : 'fine'; this.guesses = []; this.vp = []; this.sinceUpdate = 0; }
  get ready() { return this.stage === 'fine' && this.vp.length >= this.need; }
  get progress() { return this.stage === 'coarse' ? 0 : Math.min(1, this.vp.length / this.need); }

  /** Returns {pitchDeg, yawDeg, restart?} when the camera should be updated, else null. */
  update({ mask, w, h, crop, cam, lane, speed, yawRate }) {
    if (speed == null || speed < 10 || (yawRate != null && Math.abs(yawRate) > 0.012)) return null;
    return this.stage === 'coarse' ? this.#coarse(maskPoints(mask, w, h, crop, cam.w), cam) : this.#fine(lane, cam);
  }

  #coarse(px, cam) {
    let best = null;
    for (let pitchDeg = -8; pitchDeg <= 14; pitchDeg += 0.5) {
      const p = searchPair(toGround(px, cam.with({ pitchDeg, yawDeg: 0 })), { kappas: [0] });
      if (p && (!best || p.score > best.score)) best = { score: p.score, pitchDeg, yawDeg: -p.psi * 180 / Math.PI };
    }
    if (!best) return null;
    this.guesses.push(best);
    if (this.guesses.length < 20) return null;
    const pitch = this.guesses.map(g => g.pitchDeg), yaw = this.guesses.map(g => g.yawDeg);
    if (spread(pitch) > 1.5) { this.guesses = this.guesses.slice(10); return null; }
    this.stage = 'fine';
    return { pitchDeg: median(pitch), yawDeg: median(yaw), restart: true };
  }

  #fine(lane, cam) {
    if (!lane.valid || !lane.left || !lane.right || Math.abs(lane.curvature) > 6e-4) return null;
    const line = pts => {
      let n = 0, sv = 0, su = 0, svv = 0, suv = 0;
      for (const p of pts) if (p.x < 30) { const [u, v] = cam.level(p.u, p.v); n++; sv += v; su += u; svv += v * v; suv += u * v; }
      const d = n * svv - sv * sv;
      if (n < 10 || Math.abs(d) < 1e-6) return null;
      const b = (n * suv - su * sv) / d; return { a: (su - b * sv) / n, b };
    };
    const l = line(lane.inL), r = line(lane.inR);
    if (!l || !r || Math.abs(l.b - r.b) < 0.2) return null;
    const v = (r.a - l.a) / (l.b - r.b), u = l.a + l.b * v;
    const { pitchDeg, yawDeg } = cam.with({ rollDeg: 0 }).anglesFromVanishingPoint(u + cam.w / 2, v + cam.h / 2);
    if (Math.abs(pitchDeg - cam.pitchDeg) > 4 || Math.abs(yawDeg - cam.yawDeg) > 4) return null;
    this.vp.push([pitchDeg, yawDeg]); if (this.vp.length > 1500) this.vp.shift();
    if (++this.sinceUpdate < Math.min(40, this.need / 2)) return null;
    this.sinceUpdate = 0;
    return { pitchDeg: median(this.vp.map(p => p[0])), yawDeg: median(this.vp.map(p => p[1])) };
  }
}
