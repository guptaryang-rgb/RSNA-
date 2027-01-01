# Step 1 test protocol

Do the parts in order. Each one is cheaper and safer than the next, and a failure early saves the
rest. Nothing here involves a motor.

**Rules for anything with the car moving:** drive exactly as you would without the app. A passenger
handles the phone; the driver never looks at or touches it. Mount it where it doesn't block your view
or the airbags, and check your state's rule on windshield mounts.

## Part A: at home, 30 minutes

| # | Do this | Report | Good |
|---|---|---|---|
| A1 | Open the page, tap **Start camera**, allow motion, location and camera | iPhone model, iOS version, any error text | Picture appears |
| A2 | Field of view: point the phone square at a wall. Measure lens-to-wall distance and the width of wall visible edge to edge. Enter both under *Work out field of view* | The field of view | 55–75° |
| A3 | Turn check: **Turn on sensors**, hold the phone sideways as it will be mounted, **Zero the turn**, pan a quarter turn **left** | "Turned" reading | 85–95° **left** |
| A4 | Same, but tilt the nose up and down instead | "Turned" reading | Under 5° |
| A5 | Heat test: phone in its mount with fan and wired charger, camera running at anything for **20 minutes**, then **End** and **Copy report** | The report | Slowest minute ≥ 15 fps, delay ≤ 100 ms, no reload |

**A5 decides whether Safari is a viable platform at all.** If it fails, try *Fast, 320×128* under
advanced settings, then GPU = WebGL. If it still fails, stop here and report it. The lane gates say
"need data" in this test; that is expected.

If A3 reads 90° *right*, stop: every steering comparison would be backwards.

## Part B: parked, then an empty lot, 20 minutes

| # | Do this | Report | Good |
|---|---|---|---|
| B1 | Mount the phone sideways. Measure lens to ground, and lens to the car's centreline. Enter both | Height, lateral offset | Height ± 1 cm |
| B2 | Park on level ground, rotation lock off, tap **Save roll** | Roll | Under 3°. Re-aim if more |
| B3 | Check the picture: road fills the lower half, horizon near the middle, no glare or wipers across it | – | – |
| B4 | **Steering ratio.** Big empty lot, 12–15 mph, hold the wheel at exactly 90° (tape a mark at the top) for 5 seconds in a steady circle. Passenger reads "You are steering". Once left, once right | Both readings | Within 15% of each other |

From B4, the real ratio is `16 × 90 ÷ (average reading)`. Put it in the advanced settings. The
default of 16 comes from the 2017–18 ES and is not confirmed for a 2015.

## Part C: normal driving, daylight, dry

1. Start the camera while parked. The screen says *Learning angle*. It needs roughly 15 seconds of
   straight road above 25 mph with both lines visible.
2. Drive a highway with clear markings **and some bends** until you have at least **10 minutes above
   30 mph** after calibration. Aim for 25 minutes in total.
3. Whenever the drawn lane is not on the real lane, the passenger taps **Lane is wrong**. That also
   saves a picture. Don't tap when it says *No request*: admitting it can't see is correct.
4. Park, tap **End**, then **Save log and report**.

Do this on **three separate drives**. After that, one at night and one in rain. Those two don't have
to pass, but we need to know how it fails.

## The gates

The report works these out itself and prints PASS, FAIL or NEED MORE DATA.

| Check | Pass | Why this number |
|---|---|---|
| Frame rate, slowest minute | ≥ 15 fps | Slowest minute, not the average, because phones throttle as they heat up |
| Longest freeze | ≤ 0.5 s | At 65 mph that is already 15 m blind |
| Processing delay, 95th percentile | ≤ 100 ms | Delay is what makes a steering loop weave |
| Lane held | ≥ 97% | On clearly marked road |
| Longest lane dropout | ≤ 1.0 s | |
| Lane width, median | 3.4–3.9 m | US highway lanes are 12 ft (3.66 m). Outside this, height or roll is wrong |
| Lane position jitter | ≤ 4 cm | Recorded test footage gave 1–2 cm |
| Steering request jitter | ≤ 1.0° | More than this and a motor would buzz the wheel constantly |
| Curve: camera vs gyro | 0.85–1.15× | Two independent sensors should agree on how sharp a bend is |
| Request vs your steering, 95th percentile | ≤ 6° | It should broadly want what you did. Not zero: you don't drive dead centre |
| "Lane is wrong" taps | 0 | Confidently wrong is the one failure nothing downstream can catch |

These are engineering judgement for deciding whether a bench build is worth the money. They are not a
safety standard.

## What to send back

1. The copied report text from A5 and from each Part C drive
2. A2, A3, A4, B1, B2 and both B4 readings
3. The `log.csv` and `wrong-*.jpg` files from any drive that failed
4. Phone model, iOS version, and whether Safari ever reloaded the page by itself

## If a gate fails

| Failing | First thing to try |
|---|---|
| Frame rate, freeze or delay | *Fast* detail; better cooling; GPU = WebGL |
| Lane width | Re-measure camera height, redo **Save roll** |
| Curve: camera vs gyro | Redo the field of view (A2). A reading of 1.2× means the field of view is about 10% off |
| Request vs steering, with a steady one-sided average | Lateral offset or roll is wrong |
| Jitter | Stiffer mount; clean windshield; *Fine* detail if the phone has speed to spare |
| "Lane is wrong" taps | Send the pictures and log; this needs a code change, not a setting |

## What passing allows

All gates pass on three daylight drives → start the **bench prototype**: motor, roller and controller
on a spare steering wheel, on a table. It does not clear anything to be attached to the car, and no
result here clears public-road use.
