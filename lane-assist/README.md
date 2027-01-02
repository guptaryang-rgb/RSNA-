# Lane Shadow

Step 1 of a DIY lane-centering project for a 2016 Lexus ES 300h: an iPhone web page that watches the
road and works out the steering angle it *would* ask for. **In a car it only
watches: nothing it works out is sent anywhere.** You drive; it takes notes.

A separate **table-demo mode** can turn a small printed steering wheel on a desk while the phone watches
a driving video. See [`demo/`](demo/README.md).

- [`docs/TEST_PROTOCOL.md`](docs/TEST_PROTOCOL.md): what to test, which numbers to report, what counts as passing
- [`docs/DESIGN.md`](docs/DESIGN.md): how it works and why it is built this way
- [`docs/ACTUATOR_DESIGN.md`](docs/ACTUATOR_DESIGN.md): step 2, the table-top rig that turns a spare steering wheel (design only)

## Opening it on the iPhone

Safari only allows the camera on an `https://` page, so it has to be hosted. Free option, since this
repo is public: **Settings › Pages › Deploy from a branch**, pick this branch and `/ (root)`. A minute
or two later it is at `https://<user>.github.io/<repo>/lane-assist/`.

iOS 26 or later gives WebGPU; older versions fall back to WebGL. First load is about 17 MB, so open
it once on Wi-Fi.

## On a computer

```bash
cd lane-assist
python3 -m http.server 8000      # then open http://localhost:8000
npm test                         # needs Node 20+, nothing to install
```

"Analyse a video" runs the same code on a recorded clip, such as one from a dash cam. On a slow
laptop, tick *analyse every frame* in the advanced settings. Set the camera height and field of view
for whatever recorded the clip, and give it at least 30 seconds of straight-ish driving above 25 mph
so it can learn the camera angle.

## Layout

| Path | What |
|---|---|
| `src/lane.js`, `geometry.js` | Network mask → lane offset, heading, curvature; learning the phone's angle |
| `src/steering.js` | Requested steering angle, and the independent limiter |
| `src/lead.js`, `motion.js` | Car ahead; turn rate from the phone's sensors |
| `src/pipeline.js` | One frame in, one decision and log row out |
| `src/report.js` | The numbers and the pass/fail gates |
| `src/link.js`, `demo/` | Table demo only: Bluetooth link and the ESP32 program for the small printed wheel |
| `src/net.js`, `selftest.js` | Runs the network on the phone's GPU and checks the GPU gets it right |
| `src/app.js`, `hud.js`, `sensors.js` | Screens, drawing, camera/GPS/motion |
| `tools/convert_yolop.py` | Rebuilds `model/` from the original YOLOP weights |
