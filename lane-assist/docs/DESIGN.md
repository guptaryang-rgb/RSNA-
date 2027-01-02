# Step 1 design: Safari shadow-mode app

Status: step 1 of 5 in the validation order. **In a car session this app has no actuator output of any kind.**
(The table demo in `../demo/` is a separate mode, for a printed wheel on a desk.) It
watches, computes the steering angle it *would* ask for, compares that with what the driver
actually did, and logs the result.

## What it has to answer

One question: *is the lane estimate stable enough to be worth connecting to anything?* Every
feature is there to produce a number that helps answer that. If the answer is no, no motor is bought.

| In scope | Out of scope (on purpose) |
|---|---|
| Live camera, lane overlay, lead-car box | Motor, ESP32, any control output |
| GPS speed, gyro turn rate | Throttle / brake (factory cruise does this) |
| Requested steering angle + independent limiter | Driver monitoring |
| Replay of recorded video (e.g. dash cam clips) | Warnings the driver is meant to rely on |
| A report with pass/fail gates, and a CSV log | |

**What would make this a failure even if it "works":** showing a confident number when the lane is
lost. So "no estimate" is its own state (`NO REQUEST`), never 0°, and never the last good value.

## Approaches considered

**Lane detection**

| Approach | For | Against |
|---|---|---|
| Classical CV (threshold + warp + sliding window) | Tiny, fast | Breaks on exactly the cases that matter: shadows, pavement seams, bare concrete |
| **Small learned segmentation + our own geometry (chosen)** | Handles those cases; the geometry stays inspectable | 15 MB download, needs the GPU |
| openpilot's end-to-end model | Best perception available | Large, needs its exact camera warp and recurrent state; hard to debug |

Chosen model: **YOLOP** (MIT licence, trained on BDD100K). One network gives lane lines *and*
vehicles, so there is no second model to run. The drivable-area head is cut off.

**Runtime**

| Approach | For | Against |
|---|---|---|
| ONNX Runtime Web | Loads the model directly | Open issue on iOS 26.2+: CPU and memory run away in Safari's WebAssembly compiler until the tab is killed ([onnxruntime#26827](https://github.com/microsoft/onnxruntime/issues/26827)). Reported on both WebGPU builds |
| **TensorFlow.js, WebGPU with WebGL fallback (chosen)** | No WebAssembly at all, so that bug cannot occur | Model has to be converted (`tools/convert_yolop.py`) |
| Hand-written WebGPU shaders | Fastest | Much more code to trust |

## Pipeline

```
camera frame ─► crop away sky ─► YOLOP (480×192) ─┬─► lane mask ─► ground projection ─► line fit ─► Kalman filter ─┐
                                                  └─► vehicles ─► nearest in our lane (display only)               │
GPS speed ──────────────────────────────────────────────────────────────────────────────► prediction, gating ◄─────┤
gyro turn rate ─────────────────────────────────────────────────────────────────────────► prediction               │
                                                                                                                   ▼
            log + report ◄── compare with actual path (gyro ÷ speed) ◄── limiter ◄── requested steering angle ◄── lane state
```

### Coordinates
Car frame: **x forward, y left, angles positive to the left**. Steering angle positive = steer left.

### Lane offset and heading from one camera
For a camera at height *h*, a road pixel at `u` right of the vanishing point and `v` below the
horizon is at:

- lateral position `y = −h·u/v`, which does **not** depend on focal length
- forward distance `x = h·f/v`, which does

So offset accuracy depends on **camera height, horizon and roll**; field of view only matters for
distance and curvature. That is why the setup steps make you measure height and level the phone.

Both lane lines are fitted together as parallel curves `y = c0 + ψx + ½κx²` sharing heading ψ and
curvature κ. A solid line on one side therefore carries a dashed line on the other. Fit is weighted
by distance and made robust to stray pixels. A Kalman filter with state *[offset, heading,
curvature]* predicts forward using speed and gyro turn rate, which smooths without adding lag.

### Self-calibration
On straight road the lane lines' vanishing point *is* the car's direction of travel. Above 10 m/s with
little turning, the app averages it to learn the phone's pitch and yaw. Roll comes from the
phone's gravity sensor, captured once while parked on level ground.

### Requested steering angle
Pure pursuit on the filtered lane, then a bicycle model:

1. Look-ahead `Ld = 1.2 s × speed`, clamped to 8–40 m. Target point `yT = offset + ψLd + ½κLd²`.
2. Path curvature `k = 2·yT / (Ld² + yT²)`.
3. Steering-wheel angle `= ratio × (wheelbase + Kus·v²) × k`.

Pure pursuit over Stanley or PID-on-offset: it has one tuning value, it uses curvature ahead rather
than waiting for an error to appear, and it degrades gently as speed changes. Stanley's heading gain
is twitchy on a noisy camera heading; PID on offset alone lags in curves.

| Parameter | Default | Confidence |
|---|---|---|
| Wheelbase | 2.819 m | Published spec for this generation of ES |
| Steering ratio | 16.0 | Borrowed from comma's opendbc entry for the 2017–18 ES. **Not confirmed for 2016**; the test protocol measures it |
| Understeer `Kus` | 0.0045 rad/(m/s²) | Typical front-drive sedan. Assumed |

### Limiter
A separate function that takes only the request, speed and time. It applies the limits the ESP32
will later enforce on its own, so the log already shows how often they would have tripped:
lateral acceleration 2 m/s², wheel angle 30°, wheel rate 40°/s. An invalid lane gives
`NO REQUEST` and resets the limiter.

### Ground truth without touching the car
The phone cannot read the steering wheel, but `turn rate ÷ speed` is the curvature the car actually
drove. Converting that through the same bicycle model gives "the angle the driver effectively used".
The report compares it against the request. No OBD adapter is needed.

## Failure behaviour

| Condition | Result |
|---|---|
| Lane not confirmed for 0.3 s | `NO REQUEST` |
| Only one line visible for over 2 s | `NO REQUEST` |
| Lane width outside 2.5–4.6 m | `NO REQUEST` |
| No frame processed for 0.5 s | `STALE`, shown by a timer independent of the vision loop |
| No GPS fix in 3 s, or speed below 5 m/s | `NO REQUEST` |
| Phone angle not learned yet | Overlay works, but `NO REQUEST`: an unaimed camera gives confident nonsense. Excluded from the gates |
| Backgrounded, camera lost, GPU lost | Session marked, no request |

## What this already tells us about later steps

- **Safari cannot talk straight to the ESP32.** iOS Safari has no Web Bluetooth, and a page served
  over HTTPS (required for the camera) may not open a plain `ws://` connection. Before step 2, the
  realistic options are a thin native wrapper app using Core Bluetooth, or `wss://` with a
  certificate the phone trusts. This does not affect step 1.
- **The watchdog has to live on the ESP32.** The stale timer here runs in the same tab as everything
  else. If Safari freezes, it freezes too. It is a display aid, not a safety mechanism.
