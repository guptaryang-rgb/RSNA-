// Camera geometry. Car frame: x forward, y LEFT, metres. Image frame: u right, v down, pixels of a
// nominal 1280-wide frame, whatever the real video size is.
const RAD = Math.PI / 180;
export const REF_W = 1280;

export class Camera {
  /**
   * pitchDeg  + = camera looks down       yawDeg + = camera looks left of the car's nose
   * rollDeg   + = world-up leans toward image-right     lateralM + = camera left of car centre
   */
  constructor({ hfovDeg, heightM, pitchDeg = 0, yawDeg = 0, rollDeg = 0, lateralM = 0, aspect = 9 / 16 }) {
    Object.assign(this, { hfovDeg, heightM, pitchDeg, yawDeg, rollDeg, lateralM, aspect });
    this.w = REF_W; this.h = REF_W * aspect;
    this.f = this.w / 2 / Math.tan(hfovDeg * RAD / 2);
    this.cp = Math.cos(pitchDeg * RAD); this.sp = Math.sin(pitchDeg * RAD);
    this.cy = Math.cos(yawDeg * RAD); this.sy = Math.sin(yawDeg * RAD);
    this.cr = Math.cos(rollDeg * RAD); this.sr = Math.sin(rollDeg * RAD);
  }

  with(over) {
    const { hfovDeg, heightM, pitchDeg, yawDeg, rollDeg, lateralM, aspect } = this;
    return new Camera({ hfovDeg, heightM, pitchDeg, yawDeg, rollDeg, lateralM, aspect, ...over });
  }

  /** Pixel -> roll-corrected offsets from the image centre. */
  level(u, v) {
    const du = u - this.w / 2, dv = v - this.h / 2;
    return [du * this.cr + dv * this.sr, dv * this.cr - du * this.sr];
  }

  /** Pixel -> road point, or null at/above the horizon. */
  ground(u, v) {
    const [a, b] = this.level(u, v), right = a / this.f, dn = b / this.f;
    const down = this.sp + dn * this.cp;
    if (down < 1e-4) return null;
    const fwd = this.cp - dn * this.sp, k = this.heightM / down;
    return { x: k * (fwd * this.cy + right * this.sy), y: k * (fwd * this.sy - right * this.cy) + this.lateralM };
  }

  /** Road point -> pixel. Valid only for points in front of the camera. */
  project(x, y) {
    y -= this.lateralM;
    const fwd = x * this.cy + y * this.sy, right = x * this.sy - y * this.cy;
    const z = fwd * this.cp + this.heightM * this.sp, dn = this.heightM * this.cp - fwd * this.sp;
    const a = this.f * right / z, b = this.f * dn / z;
    return { u: a * this.cr - b * this.sr + this.w / 2, v: a * this.sr + b * this.cr + this.h / 2, ahead: z > 0.1 };
  }

  /** Where straight lane lines meet -> the camera's pitch and yaw relative to the car. */
  anglesFromVanishingPoint(u, v) {
    const [a, b] = this.level(u, v);
    const pitch = -Math.atan(b / this.f);
    return { pitchDeg: pitch / RAD, yawDeg: Math.atan(a / this.f * Math.cos(pitch)) / RAD };
  }

  /** Band of the frame fed to the network: full width, horizon ~41% down, sky cropped off. */
  cropFor(aspectWH) {
    const height = Math.min(this.h, this.w / aspectWH);
    const horizon = this.h / 2 - this.f * Math.tan(this.pitchDeg * RAD);
    const top = Math.max(0, Math.min(this.h - height, horizon - 0.41 * height));
    return { top, height };
  }

  /** Field of view from a tape-measure check: width of wall visible edge to edge, at a distance. */
  static hfovFromTape(visibleWidthM, distanceM) { return 2 * Math.atan(visibleWidthM / 2 / distanceM) / RAD; }
}
