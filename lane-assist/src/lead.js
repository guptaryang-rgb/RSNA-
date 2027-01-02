// Vehicle boxes from the network's raw detection heads, and which one is the car ahead in our lane.
// Display and logging only: following distance stays with the factory cruise control.
export const STRIDES = [8, 16, 32];
export const ANCHORS = [[[3, 9], [5, 11], [4, 20]], [[7, 18], [6, 39], [12, 31]], [[19, 50], [38, 81], [68, 157]]];
const sig = x => 1 / (1 + Math.exp(-x));

/** heads: three Float32Arrays, [gridH, gridW, 3 anchors x 6]. Boxes come back in network pixels. */
export function decode(heads, w, h, minScore = 0.4) {
  const out = [], floor = Math.log(minScore / (1 - minScore));
  heads.forEach((d, l) => {
    const s = STRIDES[l], gw = w / s, gh = h / s;
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) for (let a = 0; a < 3; a++) {
      const o = (y * gw + x) * 18 + a * 6;
      if (d[o + 4] < floor) continue;
      const score = sig(d[o + 4]) * sig(d[o + 5]);
      if (score < minScore) continue;
      out.push({ cx: (sig(d[o]) * 2 - 0.5 + x) * s, cy: (sig(d[o + 1]) * 2 - 0.5 + y) * s,
        w: (sig(d[o + 2]) * 2) ** 2 * ANCHORS[l][a][0], h: (sig(d[o + 3]) * 2) ** 2 * ANCHORS[l][a][1], score });
    }
  });
  return nms(out);
}

export function nms(boxes, maxIou = 0.45) {
  const keep = [];
  for (const b of [...boxes].sort((p, q) => q.score - p.score)) {
    if (keep.every(k => {
      const iw = Math.min(b.cx + b.w / 2, k.cx + k.w / 2) - Math.max(b.cx - b.w / 2, k.cx - k.w / 2);
      const ih = Math.min(b.cy + b.h / 2, k.cy + k.h / 2) - Math.max(b.cy - b.h / 2, k.cy - k.h / 2);
      const i = iw > 0 && ih > 0 ? iw * ih : 0;
      return i / (b.w * b.h + k.w * k.h - i) <= maxIou;
    })) keep.push(b);
  }
  return keep;
}

const CAR_WIDTH_M = 1.85;

/**
 * Nearest car whose tyres are inside our lane. Distance comes from where the tyres meet a flat road;
 * far away or over a crest that goes badly wrong, so if it disagrees with the car's apparent width,
 * width wins.
 */
export function pickLead(boxes, { cam, crop, w, lane }) {
  const s = cam.w / w; let best = null;
  for (const b of boxes) {
    const u = b.cx * s, v = (b.cy + b.h / 2) * s + crop.top, byWidth = CAR_WIDTH_M * cam.f / (b.w * s);
    let g = cam.ground(u, v);
    if (!g || Math.abs(Math.log(g.x / byWidth)) > 0.4) g = { x: byWidth, y: byWidth * (cam.sy - cam.level(u, v)[0] / cam.f * cam.cy) + cam.lateralM };
    if (g.x < 3 || g.x > 80) continue;   // beyond 80 m, "in our lane" is guesswork on a bend
    const centre = lane?.valid ? lane.offset + lane.heading * g.x + 0.5 * lane.curvature * g.x * g.x : 0;
    if (Math.abs(g.y - centre) > (lane?.valid ? lane.width / 2 : 1.4)) continue;
    if (!best || g.x < best.distance) best = { distance: g.x, box: b };
  }
  return best;
}

export class LeadTracker {
  constructor() { this.cur = null; this.t = -1e9; }
  update(found, t) {
    if (found) {
      const same = this.cur && t - this.t < 1 && Math.abs(found.distance - this.cur.distance) < 0.3 * this.cur.distance;
      this.cur = { ...found, distance: same ? this.cur.distance + 0.35 * (found.distance - this.cur.distance) : found.distance };
      this.t = t;
    } else if (t - this.t > 0.7) this.cur = null;
    return this.cur;
  }
}
