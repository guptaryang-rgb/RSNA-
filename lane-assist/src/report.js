// Session log, the numbers to report back, and the pass/fail gates for leaving step 1.
import { wheelAngleFor } from './steering.js';

const MIN_MINUTES = 10, GATE_SPEED = 13;     // m/s, about 30 mph
const COLS = ['t', 'dt', 'latencyMs', 'speed', 'yawRate', 'calibrated', 'valid', 'reason', 'left', 'right', 'offset', 'heading', 'curvature', 'width',
  'rawOffset', 'rawHeading', 'rawCurvature', 'request', 'limited', 'hit', 'driver', 'lead', 'pitchDeg', 'yawDeg', 'mark'];

/** parked: judged on the whole session, moving or not; the rest only on calibrated driving. */
export const GATES = [
  { id: 'fps', parked: true, name: 'Frame rate, slowest minute', unit: 'fps', need: '≥ 15', ok: x => x >= 15, of: m => m.fpsSlowest },
  { id: 'gap', parked: true, name: 'Longest freeze', unit: 's', need: '≤ 0.5', ok: x => x <= 0.5, of: m => m.gapMax },
  { id: 'latency', parked: true, name: 'Processing delay, 95th pct', unit: 'ms', need: '≤ 100', ok: x => x <= 100, of: m => m.latencyP95 },
  { id: 'valid', name: 'Lane held', unit: '%', need: '≥ 97', ok: x => x >= 97, of: m => m.validPct },
  { id: 'dropout', name: 'Longest lane dropout', unit: 's', need: '≤ 1.0', ok: x => x <= 1, of: m => m.dropoutMax },
  { id: 'width', name: 'Lane width, median', unit: 'm', need: '3.4 – 3.9', ok: x => x >= 3.4 && x <= 3.9, of: m => m.widthMedian },
  { id: 'offsetJitter', name: 'Lane position jitter', unit: 'cm', need: '≤ 4', ok: x => x <= 4, of: m => m.offsetJitterCm },
  { id: 'steerJitter', name: 'Steering request jitter', unit: '°', need: '≤ 1.0', ok: x => x <= 1, of: m => m.steerJitterDeg },
  { id: 'curveSlope', name: 'Curve: camera vs gyro', unit: '×', need: '0.85 – 1.15', ok: x => x >= 0.85 && x <= 1.15, of: m => m.curveSlope },
  { id: 'driverDiff', name: 'Request vs your steering, 95th pct', unit: '°', need: '≤ 6', ok: x => x <= 6, of: m => m.driverDiffP95 },
  { id: 'wrong', name: '"Lane is wrong" taps', unit: '', need: '0', ok: x => x === 0, of: m => m.wrongMarks },
];

const num = x => typeof x === 'number' && Number.isFinite(x);
const quantile = (a, p) => { if (!a.length) return null; const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;

/** Centred moving average over `secs`, only inside unbroken runs; null elsewhere. */
function smooth(rows, get, secs) {
  const out = new Array(rows.length).fill(null);
  for (let a = 0; a < rows.length;) {
    if (!num(get(rows[a]))) { a++; continue; }
    let b = a; while (b + 1 < rows.length && num(get(rows[b + 1])) && rows[b + 1].t - rows[b].t < 0.5) b++;
    let lo = a, hi = a, sum = get(rows[a]);
    for (let i = a; i <= b; i++) {
      while (hi < b && rows[hi + 1].t <= rows[i].t + secs / 2) sum += get(rows[++hi]);
      while (rows[lo].t < rows[i].t - secs / 2) sum -= get(rows[lo++]);
      if (rows[i].t - rows[a].t >= secs / 2 && rows[b].t - rows[i].t >= secs / 2) out[i] = sum / (hi - lo + 1);
    }
    a = b + 1;
  }
  return out;
}
const jitter = (rows, get) => { const s = smooth(rows, get, 1), e = []; rows.forEach((r, i) => { if (s[i] != null) e.push((get(r) - s[i]) ** 2); }); return e.length ? Math.sqrt(mean(e)) : null; };
const fit = (x, y) => { const mx = mean(x), my = mean(y); let xx = 0, xy = 0, yy = 0; x.forEach((a, i) => { xx += (a - mx) ** 2; xy += (a - mx) * (y[i] - my); yy += (y[i] - my) ** 2; }); return { slope: xy / xx, corr: xy / Math.sqrt(xx * yy), sd: Math.sqrt(xx / x.length) }; };

export class Session {
  constructor(info = {}) { this.info = info; this.rows = []; this.marks = []; this.events = []; }
  push(r, car) {
    const driven = num(r.yawRate) && r.speed > 5 ? r.yawRate / r.speed : null;
    this.rows.push({ ...r, driven, driver: driven == null ? null : wheelAngleFor(driven, r.speed, car) });
  }
  mark(t, kind) { this.marks.push({ t, kind }); if (this.rows.length) this.rows.at(-1).mark = kind; }
  event(t, what) { this.events.push({ t, what }); }

  summary() {
    const all = this.rows, use = all.filter(r => r.calibrated && r.speed >= GATE_SPEED), m = { frames: all.length };
    m.minutes = use.reduce((s, r) => s + Math.min(r.dt, 1), 0) / 60;
    m.totalMinutes = all.length ? (all.at(-1).t - all[0].t) / 60 : 0;
    // speed of the app itself is judged on every frame, moving or not
    const perMin = []; for (const r of all) { const k = Math.floor((r.t - all[0].t) / 60), p = (perMin[k] ??= { n: 0, from: r.t, to: r.t }); p.n++; p.to = r.t; }
    const full = perMin.filter(p => p && (p.to - p.from > 30 || p.n > 30 * 30)).map(p => (p.n - 1) / (p.to - p.from));
    m.fpsMedian = quantile(all.filter(r => r.dt > 0).map(r => 1 / r.dt), 0.5);
    m.fpsFirst = full[0] ?? null; m.fpsLast = full.at(-1) ?? null; m.fpsSlowest = full.length ? Math.min(...full) : null;
    m.gapMax = 0; for (let i = 1; i < all.length; i++) m.gapMax = Math.max(m.gapMax, all[i].t - all[i - 1].t);
    m.latencyP50 = quantile(all.map(r => r.latencyMs).filter(num), 0.5); m.latencyP95 = quantile(all.map(r => r.latencyMs).filter(num), 0.95);

    m.validPct = use.length ? 100 * use.filter(r => r.valid).length / use.length : null;
    m.dropoutMax = use.length ? 0 : null; let from = null;
    for (let i = 0; i < use.length; i++) {
      if (use[i].valid || (i && use[i].t - use[i - 1].t > 1)) from = null;
      if (!use[i].valid) { from ??= use[i].t - use[i].dt; m.dropoutMax = Math.max(m.dropoutMax, use[i].t - from); }
    }
    m.reasons = {}; for (const r of use) if (!r.valid) m.reasons[r.reason || '?'] = (m.reasons[r.reason || '?'] ?? 0) + 1;
    const w = use.map(r => r.width).filter(num);
    m.widthMedian = quantile(w, 0.5); m.widthIqr = w.length ? quantile(w, 0.75) - quantile(w, 0.25) : null;
    m.offsetMean = w.length ? mean(use.map(r => r.offset).filter(num)) : null;
    const oj = jitter(use, r => (r.laneChange ? null : r.offset)); m.offsetJitterCm = oj == null ? null : oj * 100;
    m.steerJitterDeg = jitter(use, r => r.request);

    const kc = smooth(use, r => r.curvature, 1), kg = smooth(use, r => r.driven, 1), a = [], b = [];
    kc.forEach((k, i) => { if (k != null && kg[i] != null) { a.push(kg[i]); b.push(k); } });
    m.curveSlope = m.curveCorr = null;
    if (a.length > 200) { const f = fit(a, b); m.curveSd = f.sd; if (f.sd > 2e-4) { m.curveSlope = f.slope; m.curveCorr = f.corr; } }
    const rq = smooth(use, r => r.request, 1), dr = smooth(use, r => r.driver, 1), d = [];
    rq.forEach((q, i) => { if (q != null && dr[i] != null) d.push(q - dr[i]); });
    m.driverDiffP50 = quantile(d.map(Math.abs), 0.5); m.driverDiffP95 = quantile(d.map(Math.abs), 0.95); m.driverBias = d.length ? mean(d) : null;

    m.limiter = {}; for (const r of use) for (const h of r.hit ?? []) m.limiter[h] = (m.limiter[h] ?? 0) + 1;
    m.leadPct = use.length ? 100 * use.filter(r => num(r.lead)).length / use.length : null;
    m.wrongMarks = this.marks.filter(k => k.kind === 'wrong').length;
    m.gates = GATES.map(g => { const value = g.of(m), enough = (g.parked ? m.totalMinutes : m.minutes) >= MIN_MINUTES; return { id: g.id, name: g.name, unit: g.unit, need: g.need, value, status: !num(value) ? 'need data' : !g.ok(value) ? 'fail' : enough ? 'pass' : 'need data' }; });
    m.verdict = this.info.replay ? 'REPLAY (does not count)' : m.gates.some(g => g.status === 'fail') ? 'FAIL' : m.gates.every(g => g.status === 'pass') ? 'PASS' : 'NEED MORE DATA';
    return m;
  }

  text() {
    const m = this.summary(), f = (x, d = 2) => (num(x) ? x.toFixed(d) : '–'), kv = o => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
    return [`LANE SHADOW REPORT: ${m.verdict}`,
      `${f(m.minutes, 1)} min counted (calibrated, ≥30 mph; need ${MIN_MINUTES}) of ${f(m.totalMinutes, 1)} min, ${m.frames} frames`,
      ...Object.entries(this.info).map(([k, v]) => `${k}: ${v}`), '',
      ...m.gates.map(g => `[${g.status}] ${g.name}: ${f(g.value)}${g.unit}  (need ${g.need})`), '',
      `fps median ${f(m.fpsMedian, 1)}, first min ${f(m.fpsFirst, 1)}, last min ${f(m.fpsLast, 1)}; delay median ${f(m.latencyP50, 0)} ms`,
      `lane width spread (IQR) ${f(m.widthIqr)} m; mean offset ${f(m.offsetMean)} m; curve correlation ${f(m.curveCorr)}`,
      `request - driver: median |diff| ${f(m.driverDiffP50)}°, average ${f(m.driverBias)}°`,
      `no-request frames: ${kv(m.reasons)}`, `limiter would have cut: ${kv(m.limiter)} (frames)`,
      `lead car seen ${f(m.leadPct, 0)}% of the time`,
      `marks: ${this.marks.map(k => `${k.kind}@${k.t.toFixed(0)}s`).join(' ') || 'none'}`,
      `events: ${this.events.map(e => `${e.what}@${e.t.toFixed(0)}s`).join(' ') || 'none'}`].join('\n');
  }

  csv() {
    const cell = x => (x == null || Number.isNaN(x) ? '' : typeof x === 'number' ? +x.toFixed(6) : typeof x === 'boolean' ? +x : Array.isArray(x) ? x.join('+') : String(x).replaceAll(',', ';'));
    return [COLS.join(','), ...this.rows.map(r => COLS.map(c => cell(r[c])).join(','))].join('\n') + '\n';
  }
}
