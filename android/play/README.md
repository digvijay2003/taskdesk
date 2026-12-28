# Google Play listing assets

- `screenshots/`: the raw phone screenshots (1080 × 1920, 9:16 as Play wants at most 2:1), taken in the app's demo
  ("Try the demo" on the pairing screen), so they show only sample chats. Their names are the `android` shots of
  `store/shots.json`; `python3 store/compose.py android/play/screenshots <out> play` frames them with the captions for
  the listing, `… android/play/screenshots/01-ask.png <out>/feature.png feature` renders the product feature graphic.
- `feature-graphic.png`: 1024 × 500, rendered from `feature.html` (headless Chrome, window 1024,500).
- `icon-512.png`: the 512 × 512 app icon as a full square (Play rounds it), downscaled from `web/public/brand/dreamshift-icon-square.png`.

Taking them again on an emulator (Android 15): set a 9:16 screen at density 340 and a clean status bar, open the demo
(`am start -n dev.dreamshift.mobile/dev.taskdesk.mobile.MainActivity --ez demo true`), then `adb exec-out screencap -p`
per screen; `21-dark-ask.png` with `cmd uimode night yes`.

```bash
adb shell wm size 1080x1920
adb shell wm density 340
adb shell settings put global sysui_demo_allowed 1
adb shell am broadcast -a com.android.systemui.demo -e command enter
adb shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 0941
adb shell am broadcast -a com.android.systemui.demo -e command network -e wifi hide -e mobile hide
adb shell am broadcast -a com.android.systemui.demo -e command notifications -e visible false
# … screenshots …
adb shell am broadcast -a com.android.systemui.demo -e command exit
adb shell wm size reset
adb shell wm density reset
```

```bash
google-chrome --headless=new --hide-scrollbars --allow-file-access-from-files --window-size=1024,500 \
  --screenshot=feature-graphic.png "file://$PWD/feature.html"
```

Data safety, content rating and the account: docs/maintainers/android.md, "The Play Console".
