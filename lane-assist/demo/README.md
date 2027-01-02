# Table demo

The cheapest way to show the whole idea working: a phone watches a driving video on a laptop, finds
the lane, and a small motor turns a small steering wheel to follow it. **For a table only, never a car.**

The 3D-printed parts, shopping list and assembly steps are in the *Lane assist table demo* design.

## 1. Load the ESP32 (once, on a computer)
1. Install the free [Arduino IDE](https://www.arduino.cc/en/software).
2. In **Boards Manager**, search `esp32` and install *esp32 by Espressif Systems*.
3. Open `esp32_lane_demo/esp32_lane_demo.ino`. Choose the board **ESP32 Dev Module** and its port.
4. **Pull the wire out of the ESP32's VIN pin** if the charger is wired in. Never have the charger and
   the computer's USB both powering it.
5. Press **Upload**. If it says *Connecting...* and stops, hold the board's BOOT button until it starts.
   If it says the program is too big, choose **Tools › Partition Scheme › Huge APP**.

It holds the motor at its middle as soon as it has power. Fit the gear then, as the build steps say.

## 2. Open the app
It has to be on an `https://` page (see the main [README](../README.md) for GitHub Pages).

- **iPhone:** Safari has no Bluetooth, so open the page in the free **Bluefy** app. Not tested on a real
  iPhone yet. If the camera or lane model won't run in Bluefy, use the laptop way.
- **Laptop, no phone:** open the page in Chrome or Edge and use **Analyse a video** with a driving clip.
  The same **Connect motor** button appears.

## 3. Run it
1. Play a driving video full screen: dash-cam view, clear lane lines, mostly straight for the first 20
   seconds, no captions.
2. Tap **Start table demo**. Let the laptop's screen fill as much of the phone's picture as you can.
3. Tap **Connect motor** and pick **Lane Demo**.
4. It says *Learning angle* first. The wheel stays in the middle until that reaches 100%.

| Problem | Try |
|---|---|
| Wheel turns the wrong way | Set `REVERSE` to `true` in the program and upload again |
| Wheel isn't level at rest | Change `CENTRE_US` by 10 at a time |
| Wheel barely moves, or moves too much | *How much to exaggerate the wheel*, in the advanced settings |
| *No request: no lane* | Turn screen brightness up, avoid reflections, move closer, try another clip |
| Lane lines found but the overlay is off | *Table demo: field of view* in the advanced settings |

Real lane keeping moves the wheel only a few degrees, which is hard to see across a room, so the demo
multiplies it by 3. Say so when you show it.

The wheel follows the video; it can't change where the car in the video goes.
