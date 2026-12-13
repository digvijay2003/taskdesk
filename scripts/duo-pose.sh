#!/usr/bin/env bash
# The iPhone Duo simulator's pose: Open, Closed or Partially Open (Mac only). simctl has no command for it, so this
# presses the button in Xcode's Device Hub through System Events: the calling app needs Accessibility, and Device Hub
# must be open on the booted Duo (`open -g -a /Applications/Xcode.app/Contents/Applications/DeviceHub.app`).
# Used by scripts/duo-poses.sh and the iPhone Duo lane of .github/workflows/store-shots.yml.
set -uo pipefail
POSE="${1:?Open, Closed or Partially Open}"
for _ in $(seq 1 12); do  # Device Hub can take a minute to show its window after it starts
  ERR="$(osascript - "$POSE" 2>&1 >/dev/null <<'AS'
on press(l, want)
repeat with x in l
  if class of x is list then
    if my press(x, want) then return true
  else
    try
      tell application "System Events"
        if help of x is want then
          click x
          return true
        end if
      end tell
    end try
  end if
end repeat
return false
end press
on run argv
tell application "System Events" to tell process "Device Hub"
  set l to every button of UI elements of (UI elements of (UI elements of (UI elements of (UI elements of window 1))))
end tell
if not my press(l, item 1 of argv) then error "no pose button"
end run
AS
)" && { sleep 5; exit 0; }
  sleep 5   # Device Hub still loading the device
done
echo "Device Hub: no pose button $POSE (${ERR:-})"; exit 1
