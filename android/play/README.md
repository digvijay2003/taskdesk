# Google Play listing assets

- `screenshots/`: the phone screenshots (1080 × 1920, 9:16 as Play wants at most 2:1), taken in the app's demo
  ("Try the demo" on the pairing screen), so they show only sample chats. In order: the chat list, a question card,
  a card that opens the server browser, the live view of the server browser, a done card, the to-dos.
- `feature-graphic.png`: 1024 × 500, rendered from `feature.html` (headless Chrome, window 1024,500).
- `icon-512.png`: the 512 × 512 app icon as a full square (Play rounds it), `python3 scripts/make-icon.py android/play/icon-512.png --full --size 512`.

Taking them again on an emulator (Android 15, Pixel 7 size): set a 9:16 screen and a clean status bar, open the demo,
then `adb exec-out screencap -p` per screen.

```bash
adb shell wm size 1080x1920
adb shell settings put global sysui_demo_allowed 1
adb shell am broadcast -a com.android.systemui.demo -e command enter
adb shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 0941
adb shell am broadcast -a com.android.systemui.demo -e command network -e wifi hide -e mobile hide
adb shell am broadcast -a com.android.systemui.demo -e command notifications -e visible false
# … screenshots …
adb shell am broadcast -a com.android.systemui.demo -e command exit
adb shell wm size reset
```

```bash
google-chrome --headless=new --hide-scrollbars --allow-file-access-from-files --window-size=1024,500 \
  --screenshot=feature-graphic.png "file://$PWD/feature.html"
```

Data safety, content rating and the account: docs/maintainers/android.md, "The Play Console".
