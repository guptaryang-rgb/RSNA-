Converted from [YOLOP](https://github.com/hustvl/YOLOP) `weights/yolop-320-320.onnx`
(MIT License, Copyright (c) 2021 Hust Visual Learning Team) by `../tools/convert_yolop.py`.
Lane-line and vehicle heads only; the drivable-area head is removed.

`selftest.rgb` is one 320x128 frame from Udacity's
[CarND-Advanced-Lane-Lines](https://github.com/udacity/CarND-Advanced-Lane-Lines) project video (MIT
License, Copyright (c) 2016-2018 Udacity, Inc.), and `selftest.json` is the network's known answer
on it. `../src/selftest.js` uses them to check each phone's GPU.
