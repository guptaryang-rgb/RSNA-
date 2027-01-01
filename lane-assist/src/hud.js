// Drawing only.
const C = { path: '#46d6c4', you: '#f4f1e6', seen: '#7ddc7a', guess: '#ffb640', lead: '#f4f1e6' };

/** Draws into a canvas whose pixel size is the camera's 1280-wide reference frame. */
export function drawOverlay(canvas, r) {
  const { cam } = r, W = cam.w, H = Math.round(cam.h);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const g = canvas.getContext('2d'); g.clearRect(0, 0, W, H);
  const line = (side, col, width, from = 5, to = 45) => {
    g.strokeStyle = col; g.lineWidth = width; g.lineCap = 'round'; g.beginPath();
    for (let x = from, first = true; x <= to; x += 1) {
      const p = cam.project(x, r.offset + side * r.width / 2 + r.heading * x + 0.5 * r.curvature * x * x);
      if (!p.ahead) continue; first ? g.moveTo(p.u, p.v) : g.lineTo(p.u, p.v); first = false;
    }
    g.stroke();
  };
  if (r.valid && r.calibration > 0) {   // before the phone angle is roughly known the lines would be drawn in the wrong place
    line(1, r.left ? C.seen : C.guess, 6); line(-1, r.right ? C.seen : C.guess, 6);
    line(0, C.path, 4, 5, r.target?.x ?? 30);
    if (r.target) { const p = cam.project(r.target.x, r.target.y); g.fillStyle = C.path; g.beginPath(); g.arc(p.u, p.v, 11, 0, 7); g.fill(); }
  }
  if (r.leadBox && r.lead != null) {
    const s = W / r.w, b = r.leadBox, x = (b.cx - b.w / 2) * s, y = (b.cy - b.h / 2) * s + r.crop.top;
    g.strokeStyle = C.lead; g.lineWidth = 4; g.strokeRect(x, y, b.w * s, b.h * s);
    g.font = '600 30px -apple-system, system-ui, sans-serif'; g.fillStyle = C.lead; g.fillText(`${r.lead.toFixed(0)} m`, x, y - 10);
  }
}

/** Centre-zero bar: filled = what the app would ask, notch = what the driver is doing. Left is left. */
export function drawBar(canvas, request, driver, full = 30) {
  const k = Math.min(2, devicePixelRatio || 1), W = Math.round(canvas.clientWidth * k), H = Math.round(canvas.clientHeight * k);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const g = canvas.getContext('2d'), mid = W / 2, at = a => mid - Math.max(-1, Math.min(1, a / full)) * (mid - 3 * k);
  g.clearRect(0, 0, W, H); g.fillStyle = '#2f383c'; g.fillRect(0, H * 0.35, W, H * 0.3);
  if (request != null) { g.fillStyle = C.path; const x = at(request); g.fillRect(Math.min(mid, x), H * 0.2, Math.max(2 * k, Math.abs(x - mid)), H * 0.6); }
  g.fillStyle = '#9aa7a8'; g.fillRect(mid - k / 2, 0, k, H);
  if (driver != null) { g.fillStyle = C.you; g.fillRect(at(driver) - 2 * k, 0, 4 * k, H); }
}

export const angle = a => (a == null ? '–' : Math.abs(a) < 0.05 ? '0.0°' : `${Math.abs(a).toFixed(1)}° ${a > 0 ? 'left' : 'right'}`);
