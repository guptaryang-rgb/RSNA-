// Wires camera -> network -> pipeline -> screen and log. In a car there is no output to any hardware.
// Only the table demo (a phone watching a screen, or a video file) can drive the small printed wheel.
import { Camera } from './geometry.js';
import { LaneNet } from './net.js';
import { Pipeline } from './pipeline.js';
import { mountAngles } from './motion.js';
import { Sensors, WakeLock, now, openCamera, screenAngle } from './sensors.js';
import { drawOverlay, drawBar, angle } from './hud.js';
import { MotorLink } from './link.js';

const $ = id => document.getElementById(id), MPH = 2.23694, CARS_EVERY = 3, STALE_S = 0.5, MAX_SHOTS = 15;
const DEFAULTS = { heightM: 1.30, lateralM: 0, hfovDeg: 65, rollDeg: 0, steerRatio: 16, wheelbaseM: 2.819, size: '480x192', backend: '', replayMph: 60, stepped: false, demoFovDeg: 80, demoGain: 3 };
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } } };
const cfg = { ...DEFAULTS, ...store.get('lane.cfg', {}) };
const query = new URLSearchParams(location.search);
for (const k of Object.keys(DEFAULTS)) if (query.has(k)) cfg[k] = typeof DEFAULTS[k] === 'number' ? +query.get(k) : typeof DEFAULTS[k] === 'boolean' ? query.get(k) === '1' : query.get(k);

const sensors = new Sensors(), wake = new WakeLock(), video = $('video');
let net = null, netKey = null, run = null;
const motor = new MotorLink({ onChange: s => { $('motor').textContent = { off: 'Connect motor', connecting: 'Connecting…', on: 'Motor connected' }[s]; } });
const show = id => { for (const m of ['setup', 'drive', 'report']) $(m).hidden = m !== id; scrollTo(0, 0); };
const fail = e => { console.error(e); const n = e?.name; $('error').textContent = n === 'NotAllowedError' ? 'Camera access was refused. Allow it in Settings › Apps › Safari › Camera, then reload.' : n === 'NotFoundError' ? 'No camera found on this device.' : e?.message ?? String(e); $('error').hidden = false; };

// ---------- setup screen ----------
for (const el of document.querySelectorAll('[data-k]')) {
  const k = el.dataset.k;
  el.type === 'checkbox' ? (el.checked = cfg[k]) : (el.value = cfg[k]);
  el.addEventListener('change', () => {
    if (el.type === 'number') { if (!el.checkValidity() || el.value === '') { el.value = cfg[k]; return; } cfg[k] = +el.value; } else cfg[k] = el.type === 'checkbox' ? el.checked : el.value;
    store.set('lane.cfg', cfg);
  });
}
const setCfg = (k, v) => { cfg[k] = v; document.querySelector(`[data-k=${k}]`).value = v; store.set('lane.cfg', cfg); };
$('tape').onclick = () => { const d = +$('tapeD').value, w = +$('tapeW').value; if (d > 0 && w > 0) setCfg('hfovDeg', +Camera.hfovFromTape(w, d).toFixed(1)); };
$('sensors').onclick = async () => { try { await sensors.start(); $('zero').disabled = $('level').disabled = false; $('sensors').disabled = true; } catch (e) { fail(e); } };
$('zero').onclick = () => { sensors.motion.turnedDeg = 0; };
$('level').onclick = () => {
  const roll = sensors.motion.up ? mountAngles(sensors.motion.up, screenAngle()).rollDeg : NaN;
  if (Math.abs(roll) <= 15) { setCfg('rollDeg', +roll.toFixed(1)); $('levelMsg').textContent = `Saved ${roll.toFixed(1)}°.`; } else $('levelMsg').textContent = 'Not saved. Put the phone sideways in its mount, with rotation lock off, and try again.';
};
setInterval(() => {
  if ($('setup').hidden || !sensors.on) return;
  const m = sensors.motion, a = m.up && mountAngles(m.up, screenAngle());
  $('sTurn').textContent = m.up ? `${Math.abs(m.turnedDeg).toFixed(0)}° ${Math.abs(m.turnedDeg) < 1 ? '' : m.turnedDeg > 0 ? 'left' : 'right'}` : 'no motion data';
  $('sRoll').textContent = a ? a.rollDeg.toFixed(1) + '°' : '–'; $('sPitch').textContent = a ? a.pitchDeg.toFixed(1) + '°' : '–';
  const s = sensors.speed(); $('sGps').textContent = s != null ? `${(s * MPH).toFixed(0)} mph` : sensors.gpsError || (sensors.gps ? 'fix, not moving' : 'waiting');
}, 200);
const prev = store.get('lane.session', null);
if (prev && !prev.clean) { $('crash').textContent = `The last session stopped by itself after ${((prev.last - prev.start) / 60000).toFixed(1)} min (${prev.frames} frames). If you didn't close it, include this in your report: Safari may have run out of memory.`; $('crash').hidden = false; }

// ---------- running ----------
async function loadNet() {
  if (net && netKey === cfg.backend) return;
  net = await LaneNet.load(new URL('../model/', import.meta.url).href, { prefer: cfg.backend || null, onProgress: p => { $('load').textContent = `Loading the lane model, ${Math.round(p * 100)}%`; } });
  netKey = cfg.backend;
  const [w, h] = cfg.size.split('x').map(Number);
  $('load').textContent = 'Warming up the GPU';
  for (const cars of [true, false]) await net.run(new Uint8ClampedArray(w * h * 4), w, h, cars);
  $('load').textContent = '';
}

async function begin(source) {
  $('error').hidden = true; $('go').disabled = true;
  try {
    if (!source.replay) {
      if (!window.isSecureContext) throw new Error('The camera only works when this page is opened over https.');
      if (!source.demo) await sensors.start();                       // first, while the tap still counts for iOS
      video.srcObject = await openCamera();
      const track = video.srcObject.getVideoTracks()[0]; source.label = track.label;
      track.onended = () => run?.pipe.session.event(now() - run.t0, 'camera lost');
    } else { video.srcObject = null; video.src = source.url; video.loop = false; }
    await new Promise((ok, no) => { if (video.readyState >= 2) ok(); else { video.onloadeddata = ok; video.onerror = () => no(new Error('This video could not be opened.')); } if (source.replay) video.load(); });
    await loadNet();
    if (!source.replay || !cfg.stepped) await video.play();
    start(source);
  } catch (e) { video.srcObject?.getTracks().forEach(t => t.stop()); video.srcObject = null; $('load').textContent = ''; fail(e); } finally { $('go').disabled = false; }
}

function start(source) {
  const [w, h] = cfg.size.split('x').map(Number), grab = new OffscreenCanvas(w, h), t0 = now();
  const info = { page: '1.0', source: source.replay ? 'video file' : source.label, camera: `${video.videoWidth}x${video.videoHeight}`, network: `${cfg.size} on ${net.backend}${net.fast ? '' : ' (slow path)'}, self-test error ${net.selfTest.toFixed(3)}`,
    mount: `height ${cfg.heightM} m, lateral ${cfg.lateralM} m, fov ${cfg.hfovDeg}°, roll ${cfg.rollDeg}°`, car: `ratio ${cfg.steerRatio}, wheelbase ${cfg.wheelbaseM} m`, browser: navigator.userAgent.replaceAll(',', ';') };
  if (source.demo) info.replay = `table demo, ${cfg.replayMph} mph assumed, gain ${cfg.demoGain}`;
  if (source.replay) info.replay = `${cfg.replayMph} mph assumed${cfg.stepped ? ', every frame' : ''}`;
  if (prev && !prev.clean) info['previous session'] = `stopped by itself after ${((prev.last - prev.start) / 60000).toFixed(1)} min`;
  run = { source, w, h, t0, n: 0, lastT: null, lastDone: now(), fps: 0, shots: [], alive: true, ctx: grab.getContext('2d', { willReadFrequently: true }), wall: Date.now(), beat: 0,
    pipe: new Pipeline({ mount: source.demo ? { ...cfg, hfovDeg: cfg.demoFovDeg, rollDeg: 0, lateralM: 0 } : cfg, aspect: video.videoHeight / video.videoWidth, car: { steerRatio: cfg.steerRatio, wheelbaseM: cfg.wheelbaseM }, info, learnFrames: source.demo ? 60 : 200 }) };
  $('motor').hidden = !(source.demo || source.replay); $('wrong').hidden = !$('motor').hidden;      // never offered in a car session
  document.querySelector('.shadow').textContent = source.demo ? 'Table demo. Never in a car.' : 'Shadow mode. Not steering.';
  show('drive'); wake.hold(); loop(run);
}

const nextFrame = r => new Promise(ok => {
  let done = false; const fin = () => { if (!done) { done = true; clearTimeout(timer); ok(); } }, timer = setTimeout(fin, 400);   // never wait forever
  if (r.source.replay && cfg.stepped) { video.onseeked = () => { video.onseeked = null; fin(); }; clearTimeout(timer); setTimeout(fin, 5000); video.currentTime += 1 / 15; }
  else if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(fin); else requestAnimationFrame(fin);
});

async function loop(r) {
  let errors = 0;
  while (r.alive) {
    await nextFrame(r); if (!r.alive) return;
    if (r.source.replay && (video.ended || video.currentTime >= video.duration - 0.05)) { finish(); return; }
    if (document.hidden || video.videoWidth < video.videoHeight || video.readyState < 2) { r.lastT = null; continue; }
    const seen = now(), t = r.source.replay ? video.currentTime : seen - r.t0;
    if (r.lastT != null && t - r.lastT < 0.005) continue;                                    // same frame again
    const { w, h, pipe } = r, crop = pipe.cropFor(w, h), s = video.videoWidth / pipe.cam.w;
    const fake = r.source.replay || r.source.demo, speed = fake ? cfg.replayMph / MPH : sensors.speed(), yawRate = fake ? null : sensors.yawRate();
    try {
      r.ctx.drawImage(video, 0, crop.top * s, video.videoWidth, crop.height * s, 0, 0, w, h);
      const { mask, heads } = await net.run(r.ctx.getImageData(0, 0, w, h).data, w, h, r.n % CARS_EVERY === 0);
      if (!r.alive) return;
      const dt = r.lastT == null ? 0.05 : t - r.lastT, out = pipe.step({ mask, heads, w, h, crop, t, dt, speed, yawRate, latencyMs: (now() - seen) * 1000 });
      r.lastT = t; r.n++; r.lastDone = now(); r.fps += (1 / Math.max(dt, 0.001) - r.fps) * (r.n < 5 ? 1 : 0.1); r.out = out; errors = 0;
      draw(out, r);
      if (fake) motor.send(out.limited, cfg.demoGain);
      if (!fake && r.lastDone - r.beat > 5) { r.beat = r.lastDone; store.set('lane.session', { start: r.wall, last: Date.now(), frames: r.n, clean: false }); }
    } catch (e) {
      console.error(e); pipe.session.event(t, 'error ' + String(e?.message ?? e).slice(0, 80).replaceAll('\n', ' '));
      if (++errors >= 5) { finish(); fail(new Error('The GPU stopped responding, so the session was ended. The log up to that point was kept.')); return; }
    }
  }
}

const setState = (s, text) => { const e = $('state'); if (e.textContent !== text) e.textContent = text; e.dataset.s = s; };
function draw(o, r) {
  drawOverlay($('overlay'), o); drawBar($('bar'), o.request, o.driver);
  $('req').textContent = angle(o.request); $('drv').textContent = angle(o.driver);
  $('spd').textContent = o.speed == null ? 'no GPS' : `${(o.speed * MPH).toFixed(0)} mph`;
  $('off').textContent = o.offset == null || !o.calibrated ? '–' : Math.abs(o.offset) < 0.03 ? 'centred' : `${Math.abs(o.offset * 100).toFixed(0)} cm ${o.offset > 0 ? 'right' : 'left'}`;   // centre to our left = we sit right
  $('lead').textContent = o.lead == null ? 'none' : `${o.lead.toFixed(0)} m${o.speed > 5 ? ` · ${(o.lead / o.speed).toFixed(1)} s` : ''}`;
  $('perf').textContent = `${r.fps.toFixed(0)}/s · ${o.latencyMs.toFixed(0)} ms`;
  if (!o.calibrated && o.valid) setState('warn', `Learning angle ${Math.round(o.calibration * 100)}%`);
  else if (o.request == null) setState('warn', `No request: ${o.reason}`);
  else setState('ok', 'Tracking lane');
}
// Independent of the vision loop, but still in this tab: a display aid, not a safety device.
setInterval(() => {
  if (!run?.alive || (run.source.replay && cfg.stepped) || now() - run.lastDone < STALE_S) return;
  if (run.source.replay || run.source.demo) motor.send(null);
  setState('bad', 'Stale: no new frames'); $('req').textContent = '–'; drawBar($('bar'), null, null);
  $('overlay').getContext('2d').clearRect(0, 0, $('overlay').width, $('overlay').height);
}, 100);

$('wrong').onclick = () => {
  if (!run?.out) return;
  const t = run.out.t; run.pipe.session.mark(t, 'wrong');
  $('wrong').textContent = 'Noted'; setTimeout(() => { $('wrong').textContent = 'Lane is wrong'; }, 800);
  if (run.shots.length >= MAX_SHOTS) return;
  const c = new OffscreenCanvas(960, Math.round(960 * video.videoHeight / video.videoWidth)), g = c.getContext('2d'), shots = run.shots;
  g.drawImage(video, 0, 0, c.width, c.height); g.drawImage($('overlay'), 0, 0, c.width, c.height);
  c.convertToBlob({ type: 'image/jpeg', quality: 0.8 }).then(b => shots.push({ name: `wrong-${t.toFixed(0)}s.jpg`, blob: b }));
};
$('end').onclick = finish;
document.addEventListener('visibilitychange', () => {
  if (!run?.alive) return;
  run.pipe.session.event(now() - run.t0, document.hidden ? 'hidden' : 'back');
  if (!document.hidden) { wake.hold(); if (!(run.source.replay && cfg.stepped)) video.play().catch(() => {}); }
});

function finish() {
  if (!run?.alive) return;
  run.alive = false; wake.drop(); video.pause(); video.srcObject?.getTracks().forEach(t => t.stop());
  if (!run.source.replay && !run.source.demo) store.set('lane.session', { start: run.wall, last: Date.now(), frames: run.n, clean: true });
  motor.send(null);
  const s = run.pipe.session, m = s.summary(), v = $('verdict');
  v.textContent = { PASS: 'Passed: ready for the bench step', FAIL: 'Not ready yet' }[m.verdict] ?? (m.verdict.startsWith('REPLAY') ? (run.source.demo ? 'Demo finished' : 'Video analysed') : 'Need more driving');
  $('rsum').textContent = m.verdict.startsWith('REPLAY') ? 'Videos and table demos never count toward the gates.' : `${m.minutes.toFixed(1)} of the 10 minutes needed, counted once calibrated and above 30 mph.`;
  $('gates').tBodies[0].replaceChildren(...m.gates.map(g => {
    const tr = document.createElement('tr'); for (const x of [g.name, g.value == null ? '–' : `${+g.value.toFixed(2)} ${g.unit}`, `${g.need} ${g.unit}`, g.status]) tr.insertCell().textContent = x;
    tr.lastChild.dataset.g = g.status; return tr;
  }));
  $('rtext').textContent = s.text(); show('report');
}
$('copy').onclick = async () => { try { await navigator.clipboard.writeText($('rtext').textContent); $('copy').textContent = 'Copied'; } catch { getSelection().selectAllChildren($('rtext')); $('copy').textContent = 'Selected: tap Copy'; } setTimeout(() => { $('copy').textContent = 'Copy report'; }, 1500); };
$('share').onclick = async () => {
  const stamp = new Date(run.wall).toISOString().slice(0, 16).replace(/[:T]/g, '-'), f = (n, b, type) => new File([b], `lane-${stamp}-${n}`, { type });
  const files = [f('report.txt', $('rtext').textContent, 'text/plain'), f('log.csv', run.pipe.session.csv(), 'text/csv'), ...run.shots.map(s => f(s.name, s.blob, 'image/jpeg'))];
  if (navigator.canShare?.({ files })) { try { await navigator.share({ files }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  for (const x of files) { const a = document.createElement('a'); a.href = URL.createObjectURL(x); a.download = x.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); }
};
$('again').onclick = () => { $('wrong').textContent = 'Lane is wrong'; show('setup'); };
$('go').onclick = () => begin({ replay: false });
$('demo').onclick = () => begin({ replay: false, demo: true });
$('motor').onclick = () => motor.connect().catch(e => { $('motorMsg').textContent = e.message; $('motorMsg').hidden = false; setTimeout(() => { $('motorMsg').hidden = true; }, 9000); });
$('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) begin({ replay: true, url: URL.createObjectURL(f) }); };
if (query.has('video')) { const u = new URL(query.get('video'), location.href); if (u.origin === location.origin) begin({ replay: true, url: u.href }); }
window.__lane = { get run() { return run; } };
