// One processed frame in, one decision and one log row out. No DOM, no camera, no output to hardware.
import { Camera } from './geometry.js';
import { LaneTracker, MountCalibrator } from './lane.js';
import { decode, pickLead, LeadTracker } from './lead.js';
import { Limiter, requestSteering, wheelAngleFor, VEHICLE } from './steering.js';
import { Session } from './report.js';

export class Pipeline {
  /** mount: {hfovDeg, heightM, rollDeg, lateralM, pitchDeg?, yawDeg?}; car: overrides for VEHICLE */
  constructor({ mount, aspect, car = {}, info = {}, learnFrames = 200 }) {
    this.car = { ...VEHICLE, ...car };
    this.cam = new Camera({ ...mount, aspect });
    this.tracker = new LaneTracker(); this.calibrator = new MountCalibrator({ need: learnFrames });
    this.limiter = new Limiter(undefined, this.car); this.leads = new LeadTracker();
    this.session = new Session(info);
  }

  cropFor(w, h) { return this.cam.cropFor(w / h); }

  step({ mask, heads, w, h, crop, t, dt, speed, yawRate, latencyMs = null }) {
    const cam = this.cam, lane = this.tracker.update({ mask, w, h, crop, cam, t, dt, speed, yawRate });
    const upd = this.calibrator.update({ mask, w, h, crop, cam, lane, speed, yawRate });

    const driver = speed > 5 && yawRate != null ? wheelAngleFor(yawRate / speed, speed, this.car) : null;
    // An unaimed camera gives confident nonsense, so until the mount is learned there is no request.
    const want = this.calibrator.ready || !lane.valid ? requestSteering(lane, speed, this.car) : requestSteering({ valid: false, reason: 'learning phone angle' }, speed, this.car);
    const limited = this.limiter.apply(want.angleDeg, speed, dt, driver);
    if (heads) this.leads.update(pickLead(decode(heads, w, h), { cam, crop, w, lane }), t);
    const lead = heads ? this.leads.cur : this.leads.update(null, t);

    const row = {
      t, dt, latencyMs, speed, yawRate, calibrated: this.calibrator.ready, valid: lane.valid, reason: lane.reason || want.reason, left: lane.left, right: lane.right,
      offset: lane.offset, heading: lane.heading, curvature: lane.curvature, width: lane.width, laneChange: lane.laneChange,
      rawOffset: lane.raw?.offset ?? null, rawHeading: lane.raw?.heading ?? null, rawCurvature: lane.raw?.curvature ?? null,
      request: want.angleDeg, limited: limited.angleDeg, hit: limited.hit, lead: lead?.distance ?? null, pitchDeg: cam.pitchDeg, yawDeg: cam.yawDeg,
    };
    this.session.push(row, this.car);
    const result = { ...row, driver, target: want.target, leadBox: lead?.box ?? null, cam, crop, w, calibration: this.calibrator.progress };
    if (upd) { this.cam = cam.with({ pitchDeg: upd.pitchDeg, yawDeg: upd.yawDeg }); if (upd.restart) this.tracker.reset(); }
    return result;
  }
}
