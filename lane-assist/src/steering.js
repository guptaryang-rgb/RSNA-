// Lane state -> the steering-wheel angle a lane-centering controller WOULD ask for. Display and
// logging only: nothing in this app sends it anywhere. Angles + = left.
const DEG = 180 / Math.PI;

export const VEHICLE = {
  wheelbaseM: 2.819,        // published, 2013-18 ES
  steerRatio: 16.0,         // opendbc value for the 2017-18 ES; NOT confirmed for 2016, see test B4
  understeer: 0.0045,       // rad per m/s², typical front-drive sedan, assumed
  camToRearAxleM: 1.8,      // windshield camera ahead of rear axle, approximate
};
export const CONTROL = { lookaheadS: 1.2, minLookaheadM: 8, maxLookaheadM: 40, minSpeed: 5 };
export const STEER_LIMITS = { angleDeg: 30, rateDegS: 40, lateralAccel: 2 };

/** Steady-state steering-wheel angle (deg) to drive a path of this curvature (1/m). */
export const wheelAngleFor = (curvature, v, car = VEHICLE) =>
  car.steerRatio * (car.wheelbaseM + car.understeer * v * v) * curvature * DEG;

/** Pure pursuit on the lane centreline. angleDeg is null, with a reason, whenever it can't be trusted. */
export function requestSteering(lane, v, car = VEHICLE) {
  const none = reason => ({ angleDeg: null, curvature: null, reason, target: null });
  if (!lane?.valid) return none(lane?.reason || 'no lane');
  if (v == null) return none('no GPS speed');
  if (v < CONTROL.minSpeed) return none('too slow');
  const Ld = Math.max(CONTROL.minLookaheadM, Math.min(CONTROL.maxLookaheadM, CONTROL.lookaheadS * v));
  const y = lane.offset + lane.heading * Ld + 0.5 * lane.curvature * Ld * Ld;
  const X = Ld + car.camToRearAxleM, curvature = 2 * y / (X * X + y * y);
  return { angleDeg: wheelAngleFor(curvature, v, car), curvature, reason: '', target: { x: Ld, y } };
}

/**
 * Independent limiter, standing in for the one the ESP32 will enforce. Knows nothing about lanes:
 * only the number asked for, speed, and time.
 */
export class Limiter {
  constructor(limits = STEER_LIMITS, car = VEHICLE) { this.limits = limits; this.car = car; this.last = null; }
  /** startDeg: where to start after a gap, i.e. the driver's current angle if known. */
  apply(angleDeg, v, dt, startDeg = null) {
    if (!Number.isFinite(angleDeg) || !Number.isFinite(v)) { this.last = null; return { angleDeg: null, hit: [] }; }
    const hit = [], step = this.limits.rateDegS * dt, clamp = (x, m, name) => (Math.abs(x) > m + 1e-9 ? (hit.push(name), Math.sign(x) * m) : x);
    let a = clamp(angleDeg, this.limits.angleDeg, 'angle');
    a = clamp(a, Math.abs(wheelAngleFor(this.limits.lateralAccel / Math.max(v * v, 1), v, this.car)), 'lateral');
    const from = this.last ?? startDeg ?? 0, d = a - from;
    if (Math.abs(d) > step + 1e-9) { hit.push('rate'); a = from + Math.sign(d) * step; }
    this.last = a;
    return { angleDeg: a, hit };
  }
}
