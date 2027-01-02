// Turn rate and phone tilt from the motion sensors.
// WebKit passes Core Motion's x, y, z rates straight through as alpha, beta, gamma, and its gravity
// un-negated, so on iOS the gravity vector points DOWN; the W3C convention points up.
const RAD = Math.PI / 180, MAX_AGE_S = 0.25, GRAVITY_TAU = 1.5;

export class MotionSensor {
  constructor({ ios }) { this.sign = ios ? -1 : 1; this.up = null; this.yawRate = null; this.t = -1e9; this.turnedDeg = 0; }

  /** t in seconds */
  handle(e, t) {
    const g = e.accelerationIncludingGravity, r = e.rotationRate;
    if (!g || g.x == null || !r || r.alpha == null) return;
    const now = [g.x, g.y, g.z].map(a => a * this.sign), dt = t - this.t;
    const k = this.up && dt < 1 ? Math.min(1, dt / GRAVITY_TAU) : 1;
    this.up = now.map((a, i) => (this.up ? this.up[i] + (a - this.up[i]) * k : a));
    const n = Math.hypot(...this.up); if (n < 1) return;
    this.yawRate = (r.alpha * this.up[0] + r.beta * this.up[1] + r.gamma * this.up[2]) / n * RAD;
    if (dt < 0.2) this.turnedDeg += this.yawRate / RAD * dt;
    this.t = t;
  }
  /** rad/s, + = turning left; null if there is no fresh reading */
  read(t) { return t - this.t <= MAX_AGE_S ? this.yawRate : null; }
}

/** Camera pitch/roll from the world-up direction in device axes. screenAngle: 90 or 270 in landscape. */
export function mountAngles(up, screenAngle) {
  const n = Math.hypot(...up), a = screenAngle * RAD, [x, y, z] = up.map(c => c / n);
  const right = x * Math.cos(a) - y * Math.sin(a), top = x * Math.sin(a) + y * Math.cos(a);
  return { pitchDeg: Math.asin(Math.max(-1, Math.min(1, z))) / RAD, rollDeg: Math.atan2(right, top) / RAD };
}
