// Browser wrappers: motion, GPS, camera, wake lock. Times are performance.now() seconds.
import { MotionSensor } from './motion.js';
export const now = () => performance.now() / 1000;
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const screenAngle = () => ((screen.orientation?.angle ?? window.orientation ?? 0) + 360) % 360;

export class Sensors {
  constructor() { this.motion = new MotionSensor({ ios: isIOS() }); this.gps = null; this.gpsError = ''; this.on = false; }
  /** Must be called straight from a tap: iOS only shows the motion prompt then. */
  async start() {
    if (this.on) return;
    const D = window.DeviceMotionEvent;
    if (D?.requestPermission) { const a = await D.requestPermission().catch(() => 'denied'); if (a !== 'granted') throw new Error('Motion access was refused. Close this tab, reopen it, and allow motion.'); }
    window.addEventListener('devicemotion', e => this.motion.handle(e, now()));
    navigator.geolocation?.watchPosition(
      p => { const s = p.coords.speed; this.gps = { t: now(), speed: s != null && s >= 0 ? s : null, acc: p.coords.accuracy }; this.gpsError = ''; },
      e => { this.gpsError = e.code === 1 ? 'location refused' : 'no GPS'; }, { enableHighAccuracy: true, maximumAge: 0 });
    this.on = true;
  }
  speed() { return this.gps && now() - this.gps.t < 3 ? this.gps.speed : null; }
  yawRate() { return this.motion.read(now()); }
}

export async function openCamera() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('No camera access here. The page must be opened over https.');
  const want = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
  let s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...want, facingMode: { ideal: 'environment' } } });
  // Pin the plain wide lens: the combined "dual/triple" camera can switch lenses and change the view.
  const label = s.getVideoTracks()[0].label, plain = (await navigator.mediaDevices.enumerateDevices()).find(d => d.kind === 'videoinput' && /^back camera$/i.test(d.label));
  if (plain && plain.label !== label) {
    s.getTracks().forEach(t => t.stop());
    s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...want, deviceId: { exact: plain.deviceId } } });
  }
  return s;
}

export class WakeLock {
  async hold() { this.want = true; try { this.lock = await navigator.wakeLock?.request('screen'); } catch { /* not fatal */ } }
  drop() { this.want = false; this.lock?.release().catch(() => {}); this.lock = null; }
}
