# Step 2 design: moving the steering wheel

A motor turns a rubber roller; the roller presses on the steering wheel's rim and nudges it. It is
the same idea as Trimble's EZ-Steer for tractors, which has been sold for years. This document covers
a **table-top rig with a spare steering wheel**. Nothing here is ready to go in the car, and the
section on the car explains what is missing and why.

The 3D model and assembly steps live in the *Steering nudge bench rig* design. This file covers the
forces, electronics, software, tests and stages.

> **Not ready to build.** A safety check found that the arm can't be re-armed by hand as drawn: with the
> roller on the rim, the magnet still has to lift a steel disc 3 mm, and by estimate it can't pull
> that far. It needs a small hand lever first. Don't buy parts yet.

## The idea that keeps it overridable

Three separate things each cap what it can do. None relies on the others, and two are not software.

| Cap | Set by | Limits the push at the rim to |
|---|---|---|
| The roller slips | Spring, with a stop so it can't be over-tightened | about 28 N (35 N spring, grippy rubber) |
| Motor current limit | A resistor on the motor driver | about 33 N, even if the roller were glued on |
| Slow gearing | 100:1 gearbox | Speed, not force: about 80°/s flat out |

For comparison, the UN rule for factory lane-keeping (R79) says a driver must be able to override
with no more than 50 N at the rim. This is meant to stay well under that, and test T2 checks it.

**And it is meant to fall away when power is lost.** An electromagnet holds the roller against the
wheel. Cut the power for any reason and the magnet should let go, and a spring and gravity should
drop the roller clear (about 15 mm in the model). A seized gearbox then can't hold the wheel either. Re-arming is
done by hand, so it can't re-engage itself after a fault.

This changes the original brief, which relied on slip alone. Slip doesn't help if something jams.

Two rules follow:
- **Never wedge, tie or bolt the arm up.** That removes the only protection against a jam.
- **It is only meant to let go when it hangs upright below the rim.** By estimate, at the side of the
  rim less than half the release force is left, and above the rim gravity would hold it on.

## Sizing

Wheel radius 0.19 m, roller radius 0.025 m, so the roller turns 7.6 times per turn of the wheel.

| Spring force | Worn or oily rim (μ 0.4) | Normal (μ 0.6) | Grippy (μ 0.8) |
|---|---|---|---|
| 20 N | 1.5 Nm | 2.3 Nm | 3.0 Nm |
| 30 N | 2.3 Nm | 3.4 Nm | 4.6 Nm |
| 35 N | 2.7 Nm | 4.0 Nm | 5.3 Nm |

The model's spring adjusts from about 19 to 32 N.

So the brief's 2–4 Nm is reachable, but **only count on about 2.5 Nm**, because rubber on leather
varies that much.

Motor: 12 V, 37 mm, 100:1 gearmotor with encoder (Pololu 37D class). Worst-case slip needs 0.7 Nm at
the roller, roughly 20% of what such a motor can do, at about 1.3 A. Set the driver's hardware limit
to **1.5 A**. Confirm speed (about 100 rpm) and stall figures (about 34 kg·cm, 5.5 A) on the listing
before buying; the calculations above assume them.

**The roller slips, so the motor's own encoder does not tell you where the steering wheel is.** A
small sprung idler wheel with its own encoder rides on the rim and measures the real movement. The
difference between the two is also the best sign that somebody has grabbed the wheel.

## Electronics

```
12 V bench supply (limit 3 A)
  └─ 3 A fuse ─ STOP button ─ hold-to-run switch ─ watchdog relay ─┬─ motor driver ─ motor
                (latching,     (let go = off)      (drops if the   │   (through a 5 A Schottky diode)
                 normally                           ESP32 stalls)  └─ holding magnet
                 closed)
USB power ─ ESP32 (stays alive after a cut, so it can record why)
              in:  motor encoder, idler encoder, shaft angle sensor, motor current, STOP/hold state
              out: motor speed + direction, watchdog pulse, status light
              link: USB cable to a laptop on the bench
```

- All three contacts are **in series with the motor and magnet power**. None asks the software.
- The watchdog is a small timer chip (74HC123 or similar) that the ESP32 must pulse every 20 ms. If
  the pulses stop for 100 ms, the relay drops. A crashed or looping program is meant to end that way.
- Put a TVS or Zener clamp across the magnet coil, not a plain diode. A plain diode keeps current
  circulating and the magnet hangs on noticeably longer.
- **The diode feeding the motor driver is not optional.** Without it, the magnet's turn-off kick pulls
  the driver's supply below ground, which can damage it, and the driver's stored charge keeps feeding
  the magnet after the cut. Both slow the release.
- The magnet stays on the whole time the rig is armed. Use one of 6 W or less. Its plate could still
  reach 50–70 °C, enough to burn, so mark it HOT.
- Put 10 kΩ from the watchdog chip's input to ground. Without it, that wire floats while the ESP32
  resets or is being programmed, and stray noise could keep the relay on.
- Put a third clamp (P6KE18CA) across the motor driver's supply, and use a 35 V capacitor there. The
  series diode traps braking energy, which can otherwise overvolt the driver.
- The relay contact sees a surge each time it closes onto that capacitor, and a welded contact gives no
  sign. That is why the reset test below is repeated before every session.
- Driver: pick one with a hardware-set current limit and a current output (DRV8874 type).

Timer values, current-limit resistors and pin numbers must be checked against the datasheets of the
parts you actually buy.

## Software on the ESP32

Not written yet. Leave the motor unplugged until it is.

The wiring tests only need this. It pulses the watchdog and does nothing else. It has not been run on
hardware. The pulses come from the main loop on purpose, so that a hang stops them; don't move them to
a hardware timer, and never bridge the relay to get round a missing program.

```cpp
const int PULSE = 33;
void setup() { pinMode(PULSE, OUTPUT); }
void loop()  { digitalWrite(PULSE, HIGH); delay(10); digitalWrite(PULSE, LOW); delay(10); }
```

`OFF → READY → ARMED (roller pushed up by hand, switch held) → ACTIVE → FAULT`. FAULT latches, and
the only way out is to re-arm by hand.

200 times a second: read sensors → check every fault → limit the request → control angle → set the
motor. The phone or laptop only ever sends *an angle it would like*. The ESP32 applies its own limits
and never trusts the sender's.

| Limit or fault | Value | Result |
|---|---|---|
| Requested angle | ±30° | Clipped |
| Rate of change | 40°/s | Clipped |
| No fresh request | 250 ms | Cut |
| Roller moving, wheel not (or the reverse) | over 15°/s for 60 ms | Cut: hand on wheel, or slipping |
| Motor current near its limit | over 1.2 A for 100 ms | Cut |
| Wheel moving against the command | over 2° | Cut |
| A sensor missing or giving nonsense | any | Cut |

## The steps

### Phase 0: free checks that can end the project early
0. **Check whether the car already has steering assist.** On the 2016 ES 300h, Lexus sold radar cruise
   in an optional package *with* Lane Departure Alert with Steering Assist. Look for an LDA switch, a
   camera at the top of the windshield, and "Steering Assist" in the settings. If it is there, the
   car's own power steering can already take steering commands, and a motor on the rim is the wrong
   approach.
1. **Finish the phone app's 20-minute heat test** (A5 in `TEST_PROTOCOL.md`). No usable phone, no
   reason to buy a motor.
2. **Get a rough idea of your steering effort (optional).** An earlier version of this step had a
   passenger hook a scale to the rim at 10–15 mph. **Don't do that:** it puts a metal hook and an arm in
   front of a live airbag in a moving car. If you do measure it: empty lot, 50 m clear, walking pace,
   both belted, a soft cloth loop round the rim on the passenger's side, and nothing across the middle
   of the wheel. 12 N (1.2 kg) or less suits the roller; over 15 N is more than it can promise. Effort
   changes with speed, so this is only a guide.
3. Measure your steering wheel: outside diameter, rim thickness, leather or wood at the bottom, and
   whether the outside is truly round.

### Phase 1: build the rig
4. Get a spare wheel **without its airbag**. A used airbag is an explosive device; never buy, store or
   dismantle one for this. A plain 380 mm leather aftermarket wheel works too.
5. Build the base, post, shaft, friction drag and drive arm from the 3D design's steps.
6. With no motor wired, set the spring: pull the rim with the luggage scale while holding the roller
   still, and adjust until it slips at 15–28 N.

### Phase 2: electronics, arm swung away from the wheel
7. Wire the power chain first, with a lamp in place of the motor. Prove that STOP, releasing the
   switch, and unplugging the ESP32 each put the lamp out.
8. Add the magnet and prove that each of those three drops the arm.
9. Add the motor and sensors. Check directions by hand-turning before powering anything.

### Phase 3: bench tests

| # | Test | Pass |
|---|---|---|
| T1 | Slip force at 12 positions round the rim | All 10–28 N |
| T2 | Turn the wheel one-handed against it at full push | Under 30 N on the scale |
| T3 | STOP, release switch, pull power: 20 times each. Film in slow motion | Roller clear within 0.25 s, 60 of 60 |
| T4 | Lock up the program, unplug the laptop: 20 each. Then hold the ESP32's reset button with the switch held, before every session | Same, 40 of 40. Nothing comes on during a reset |
| T5 | Jam the roller, then cut power | Wheel turns freely |
| T6 | Follow ±10° slow sweeps with the drag at 2 Nm | Within 2° |
| T7 | Grab the wheel 50 times at random | Cut within 0.2 s, 50 of 50 |
| T8 | Replay an hour of your own recorded drives | No false cuts, motor under 60 °C |
| T9 | Repeat T1, T2 and T7 with the rim damp, dusty, and wiped with hand lotion | Weaker is fine. Missed grabs are not |

T8 is where step 1 pays off: the phone app's `log.csv` has a `limited` column, which is exactly the
stream of angles this rig would be asked for.

**One failure in T3, T4, T5 or T7 means redesign, not retry.**

### Phase 4: parked
Only after every bench test passes, and after the car mount below is solved. Car in Park, steering
powered, wheels straight. Repeat T2, T3, T4 and T7. Tyres on dry ground resist far more than when
rolling, so expect the roller to slip.

### Phase 5: closed lot
Private, empty, nothing to hit within 50 m. Driver's hands at the wheel, passenger holding the
hold-to-run switch. 10 mph first, 15 mph at most. Straight painted line first, then gentle bends.
Remove the unit from the car before driving home.

The phone app needs changes first: it gives no request below 11 mph, and it learns the phone's angle
only above 22 mph.

**This is where the project stops.** No public roads.

## Why there is a speed cap

Suppose a fault turns the wheel at full speed for a quarter of a second before everything lets go.
That is 20° of steering wheel:

| Speed | Sideways pull | Over the lane line in |
|---|---|---|
| 15 mph | 0.3 m/s² | about 2.4 s |
| 65 mph | 2.8 m/s² | about 0.8 s |

Same fault, same rig. At lot speed a driver has time to react. At highway speed most people would not.
Carmakers solve this with duplicate sensors, processors and power, and years of testing.

## The car mount: not designed yet, on purpose

1. **The driver's knee airbag.** The brief says the bottom of the wheel is out of the airbag path.
   That is true for the one in the wheel, but this generation of ES also has a **driver's knee
   airbag**, which fires from the lower dash into the space a bracket under the column would fill.
   Lexus manuals warn against attaching anything there because it can become a projectile.
2. **The column moves.** If yours has power tilt and telescope with easy exit, it drives itself away
   when you switch off. Anything clamped to it or wedged near it must allow for that.
3. **The rim is not one material.** Measured from a photo of the wood-trimmed wheel, the leather at the
   bottom only reaches about 19° each way; beyond that is varnished wood, which grips differently. The
   leather at the sides reaches about 30° each way. On this wheel a bottom roller must be limited to
   about 15°, and T1 must be repeated on the real wheel.
4. **The plastic shroud** is thin and clipped together, so it is not a mount.

| Position | Problem | Verdict |
|---|---|---|
| Under the column, bottom of the rim | Knee airbag, driver's knees, above the pedals | No |
| Windshield or dash, top of the rim | Front airbag path, blocks the view | No |
| Base strapped to the centre armrest, arm to the right side of the rim | Edge of the front airbag, and it is where the right hand goes. Gear lever and start button must stay reachable. **The fall-away release would barely work in this position** | Least bad, but it needs a different release first. Closed lot only, removed for the drive home |

Designing that last one needs measurements from the car: armrest to rim, rim height above the
armrest, and the space left around the gear lever. It may still come out that it isn't acceptable. If
so, the bench rig is the finished project.

## Parts for the bench rig

Prices are rough estimates, not quotes.

| Part | Spec | About |
|---|---|---|
| Spare steering wheel, no airbag | 380 mm, leather | $40–100 |
| Gearmotor with encoder | 12 V, 37 mm, 100:1, 6 mm shaft | $55–65 |
| Motor driver | DRV8874 type, hardware current limit | $10–15 |
| ESP32 board | Any with USB | $8–12 |
| Rubber roller and coupling | 50 × 30 mm, soft (40–50 Shore A), 8 mm bore, plus a 6-to-8 mm shaft coupling | $14–25 |
| Holding electromagnet | 12 V, 6 W or less, rated at least 250 N | $8–12 |
| Idler encoder + shaft sensor | 2 × AS5600 with magnets | $8–12 |
| STOP button, 5 A Schottky diode | Latching mushroom, normally closed, rated for 5 A | $9–13 |
| Hold-to-run switch | Momentary, normally open | $5–8 |
| Watchdog | 74HC123, relay, transistor, diodes | $8 |
| 12 V supply, fuse holder, 3 A fuses, wire | Current-limited bench supply preferred | $25–60 |
| Shaft, 2 bearing blocks, hub, bolts, springs, plywood | See the 3D design | $40–60 |
| Luggage scale | Reads newtons or kg | $10 |
| **Total** | | **about $240–400** |

Buy nothing until the re-arm lever is designed and you know whether the car already has steering assist.

## Sources

- Friction-roller steering as a product: [Trimble EZ-Steer](https://agriculture.trimble.com/product/ez-steer-assisted-steering-system)
- 50 N override limit: [UN R79 amendment text](https://www.marklines.com/statics/unece/pdf_201901/R079r3am2e.pdf), paragraph 5.1.6.2.8 (not
  checked against the 2025 consolidated version)
- Steering assist packaged with radar cruise on the 2016 ES 300h: [Lexus announcement](https://pressroom.lexus.com/releases/2016+lexus+es+300h+luxury+look.htm)
- Ten airbags including the driver's knee, this generation: [Lexus 2013 ES announcement](https://pressroom.lexus.com/2013-lexus-es350-es300h-hybrid-enhanced-handling-signature-design/)
- "Do not attach" warning: [Lexus ES 350 manual](https://www.manualslib.com/manual/1216584/Lexus-Es-350.html?page=94) (a related model, not the 2016 ES 300h)
