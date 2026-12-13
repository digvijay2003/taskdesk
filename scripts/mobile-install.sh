#!/usr/bin/env bash
# Builds the Taskdesk app (ios/, iPhone and iPad) and installs it on every paired iPhone and iPad (USB cable, or the same Wi-Fi after the first install), then pairs it.
# Needs Xcode with the iOS platform, xcodegen (brew install xcodegen) and an Apple ID in Xcode › Settings › Accounts.
# Without that Apple ID it signs with a provisioning profile already on this Mac (scripts/ios-profile.py), as long as
# one fits; a build that fails stops here with Xcode's own error.
# TASKDESK_TEAM: your Apple developer team id (default: the team of the first "Apple Development" certificate).
# TASKDESK_BUNDLE_ID: the app's bundle id (default dev.taskdesk.mobile). Set it to update an app that was installed
#   under another id; a new id installs a second app next to the old one, which has to be paired again.
# TASKDESK_PAIR: what happens after the install:
#   local (default)          pair with the Taskdesk on this Mac (mobile-pair.sh)
#   skip                     keep the pairing the app already has (e.g. with a Taskdesk server)
#   taskdesk://pair?…        pair with this link (from the server's mobile-pair.sh); it holds the token, keep it private
#   taskdesk://join?…        a server on the Taskdesk network (docs/mesh.md): its phone invite link (⇧I, or Settings ›
#                            Places › Taskdesk network › Add a phone); joins and pairs, no Tailscale on the phone
# TASKDESK_OTA: install over the air from a Taskdesk server instead of by cable or Wi-Fi from this Mac:
#   ssh-host:/dir (e.g. myserver:/srv/ota/alice). The script builds here, copies the app, manifest.plist and index.html
#   there with scp, and prints the page to open in Safari on the iPhone ("Install"). The dir must be served over
#   HTTPS on the tailnet (tailscale serve); TASKDESK_OTA_URL is its address (e.g. https://myserver.tailXXXX.ts.net/ota/alice).
#   The iPhone needs only Tailscale, not this Mac's Wi-Fi; it must be in the app's provisioning profile (one cable
#   install registers it). The pairing stays. A server with only the Taskdesk network: Safari cannot open it (that
#   network lives inside the app), so serve the dir on a public HTTPS name (a reverse proxy) or use TestFlight.
# TASKDESK_PUSH: auto (default) tries a build with push notifications first and builds without when the team cannot
#   sign them (a free Apple ID); off builds without push at once. Push also needs an APNs key on the Taskdesk side
#   (scripts/push-key.sh) and TASKDESK_APNS_TOPIC=<your bundle id> there. docs/iphone.md has the whole guide.
# These can also go into ~/.taskdesk/mobile.env (KEY=value lines), so every run uses them; the environment wins.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CONF="${TASKDESK_DATA:-$HOME/.taskdesk}/mobile.env"
if [ -r "$CONF" ]; then
  while IFS='=' read -r KEY VALUE; do
    case "$KEY" in TASKDESK_TEAM|TASKDESK_BUNDLE_ID|TASKDESK_PAIR|TASKDESK_DEVICE|TASKDESK_OTA|TASKDESK_OTA_URL|TASKDESK_PUSH) ;; *) continue ;; esac
    [ -n "${!KEY:-}" ] || export "$KEY=$VALUE"
  done < <(sed -e 's/^[[:space:]]*export[[:space:]]*//' -e 's/^[[:space:]]*//' "$CONF" | grep -E '^[A-Z_]+=' | sed -E "s/=[\"']?([^\"']*)[\"']?[[:space:]]*$/=\1/")
fi
export TASKDESK_BUNDLE_ID="${TASKDESK_BUNDLE_ID:-dev.taskdesk.mobile}"
PAIR="${TASKDESK_PAIR:-local}"
PUSH="${TASKDESK_PUSH:-auto}"
case "$PUSH" in auto|off) ;; *) echo "TASKDESK_PUSH must be auto or off." >&2; exit 1 ;; esac
OTA="${TASKDESK_OTA:-}"
OTA_URL="${TASKDESK_OTA_URL:-}"; OTA_URL="${OTA_URL%/}"
if [ -n "$OTA" ]; then
  case "$OTA" in ?*:/?*) ;; *) echo "TASKDESK_OTA must be ssh-host:/dir, e.g. myserver:/srv/ota/alice." >&2; exit 1 ;; esac
  case "$OTA_URL" in https://?*) ;; *) echo "TASKDESK_OTA needs TASKDESK_OTA_URL, the https:// address of that dir (iOS installs only over HTTPS)." >&2; exit 1 ;; esac
fi
case "$PAIR" in local|skip|taskdesk://pair\?*|taskdesk://join\?*) ;; *) echo "TASKDESK_PAIR must be local, skip, a taskdesk://pair?… link or a phone invite link (taskdesk://join?…)." >&2; exit 1 ;; esac
TEAM="${TASKDESK_TEAM:-$(security find-certificate -c 'Apple Development' -p 2>/dev/null | openssl x509 -noout -subject 2>/dev/null | sed -n 's/.*OU=\([A-Z0-9]*\).*/\1/p')}"
[ -n "$TEAM" ] || { echo "No Apple Development certificate. Sign in to Xcode › Settings › Accounts first." >&2; exit 1; }
# Finds the paired iPhones and iPads. Over Wi-Fi they often show as "unavailable" until CoreDevice sees them again,
# but the install wakes the connection, so any paired device counts. Reachable ones come first.
find_devices() {
  local json; json="$(mktemp -t taskdesk-devices)"
  xcrun devicectl list devices --quiet --timeout 10 --json-output "$json" >/dev/null 2>&1 || true
  /usr/bin/python3 - "$json" <<'PY' || true
import json, sys
try: devs = json.load(open(sys.argv[1]))["result"]["devices"]
except Exception: sys.exit()
found = [d for d in devs if d.get("hardwareProperties", {}).get("deviceType") in ("iPhone", "iPad")
         and d.get("connectionProperties", {}).get("pairingState") == "paired"]
rank = lambda d: (d["connectionProperties"].get("tunnelState") != "connected",
                  d["connectionProperties"].get("transportType") is None)
for d in sorted(found, key=rank):
    print(d["identifier"] + "\t" + d.get("deviceProperties", {}).get("name", d["hardwareProperties"]["deviceType"])
          + "\t" + d["hardwareProperties"].get("udid", ""))
PY
  rm -f "$json"
}
# TASKDESK_DEVICE: install only on this device (its identifier, UDID or name from `xcrun devicectl list devices`).
DEVICES=""
for _ in 1 2 3; do
  DEVICES="$(find_devices)"
  [ -z "${TASKDESK_DEVICE:-}" ] || DEVICES="$(printf '%s\n' "$DEVICES" | awk -F'\t' -v d="$TASKDESK_DEVICE" '$1 == d || $2 == d || $3 == d')"
  [ -n "$DEVICES" ] && break
  sleep 3
done
# A device CoreDevice does not list as paired yet: try it anyway (the install wakes the connection).
[ -n "$DEVICES" ] || DEVICES="${TASKDESK_DEVICE:+$TASKDESK_DEVICE	$TASKDESK_DEVICE}"
[ -n "$DEVICES" ] || [ -n "$OTA" ] || { echo "No paired iPhone or iPad found. Unlock it and join the same Wi-Fi (or connect it by cable). First time: pair it once by cable in Xcode › Devices." >&2; exit 1; }
cd "$ROOT/ios"
APP="$ROOT/ios/build/Build/Products/Release-iphoneos/Taskdesk.app"
LOG="$(mktemp -t taskdesk-build)"
WORK="$(mktemp -d -t taskdesk-sign)"
trap 'rm -rf "$LOG" "$WORK"' EXIT
# The error lines of the last build (xcodebuild hides them under -quiet only from the terminal, not from the log).
build_errors() { grep -E 'error:|BUILD FAILED' "$LOG" | sed 's/^.*error: /  /' | sort -u | head -12; }
# With push notifications (a paid Apple developer team). A free team cannot sign that: then build once more without.
# Building for each device by its UDID makes Xcode add a new iPhone or iPad to the team's provisioning profile
# (a generic iOS build does not, and the device then refuses the app). A device it cannot build for is skipped.
# Everything xcodebuild says goes into $LOG; a build that fails leaves no app behind.
build() {
  "$(git rev-parse --show-toplevel)/scripts/onepassword-sdk-ios.sh"  # the 1Password SDK the app bundles
  "$(git rev-parse --show-toplevel)/scripts/mesh-ios.sh"  # the Taskdesk network (gomobile, pinned Go)
  # With push also the notification extension's Keychain group (the sealing key, ios/Taskdesk/PushSeal.swift).
  TASKDESK_TEAM="$TEAM" TASKDESK_ENTITLEMENTS="$1" TASKDESK_NOTIFY_ENTITLEMENTS="${1:+TaskdeskNotify/TaskdeskNotify.entitlements}" TASKDESK_AUTOFILL_ENTITLEMENTS="${1:+TaskdeskAutoFill/TaskdeskAutoFill.entitlements}" TASKDESK_SHARE_ENTITLEMENTS="${1:+TaskdeskShare/TaskdeskShare.entitlements}" xcodegen generate --quiet
  rm -rf "$APP"
  local built=0 udid
  for udid in $(printf '%s\n' "$DEVICES" | cut -f3); do
    [ -n "$udid" ] || continue
    xcodebuild -project Taskdesk.xcodeproj -scheme Taskdesk -configuration Release -destination "id=$udid" \
      -allowProvisioningUpdates -allowProvisioningDeviceRegistration -derivedDataPath "$ROOT/ios/build" build -quiet >>"$LOG" 2>&1 && built=1
  done
  [ "$built" = 1 ] || xcodebuild -project Taskdesk.xcodeproj -scheme Taskdesk -configuration Release -destination 'generic/platform=iOS' \
    -allowProvisioningUpdates -allowProvisioningDeviceRegistration -derivedDataPath "$ROOT/ios/build" build -quiet >>"$LOG" 2>&1 || return 1
  [ -d "$APP" ]
}
# Without an Apple ID in Xcode (or when Xcode cannot get a profile): sign with a profile that is already on this Mac
# (ios-profile.py picks it: this team, this app, not expired), with the team's "Apple Development" certificate.
# Such a profile only covers the devices it was made for, and it cannot be renewed here: Xcode › Settings › Accounts.
sign_with_local_profile() {
  local files=() f n=0
  for f in "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"/*.mobileprovision "$HOME/Library/MobileDevice/Provisioning Profiles"/*.mobileprovision; do
    [ -f "$f" ] || continue
    security cms -D -i "$f" > "$WORK/p$n.plist" 2>/dev/null || continue
    files+=("$f"); n=$((n + 1))
  done
  local decoded=() i
  for ((i = 0; i < n; i++)); do decoded+=("$WORK/p$i.plist"); done
  local picked
  picked="$(/usr/bin/python3 "$ROOT/scripts/ios-profile.py" --team "$TEAM" --bundle "$TASKDESK_BUNDLE_ID" \
    --devices "$(printf '%s\n' "$DEVICES" | cut -f3 | paste -sd, -)" --entitlements "$WORK/entitlements.plist" ${decoded[@]+"${decoded[@]}"})" || return 1
  # shellcheck disable=SC2034 # set by the eval below (ios-profile.py prints them all)
  local P_FILE P_BUNDLE P_UUID P_NAME P_EXPIRES P_DEVICES P_CERTS
  eval "$picked"
  echo "Signing with the profile on this Mac: $P_NAME (valid until $P_EXPIRES)."
  [ "$P_BUNDLE" = "$TASKDESK_BUNDLE_ID" ] || echo "The app keeps its bundle id $P_BUNDLE (the one that profile is for; TASKDESK_BUNDLE_ID sets it for good)."
  export TASKDESK_BUNDLE_ID="$P_BUNDLE"
  local identity
  identity="$(security find-identity -v -p codesigning | awk '{print $2}' | grep -xF -f <(printf '%s\n' "${P_CERTS//,/$'\n'}") | head -1 || true)"
  [ -n "$identity" ] || { echo "None of the certificates of that profile is in this Mac's keychain." >&2; return 1; }
  TASKDESK_TEAM="$TEAM" TASKDESK_ENTITLEMENTS="" xcodegen generate --quiet
  rm -rf "$APP"
  xcodebuild -project Taskdesk.xcodeproj -scheme Taskdesk -configuration Release -destination 'generic/platform=iOS' \
    -derivedDataPath "$ROOT/ios/build" build -quiet CODE_SIGNING_ALLOWED=NO >>"$LOG" 2>&1 && [ -d "$APP" ] || return 1
  cp "${files[$P_FILE]}" "$APP/embedded.mobileprovision"
  # No push in this build, and that profile does not cover the notification extension: leave it out.
  rm -rf "$APP/PlugIns/TaskdeskNotify.appex"
  for f in "$APP"/Frameworks/* "$APP"/PlugIns/*; do
    [ -e "$f" ] && codesign -f -s "$identity" "$f" >>"$LOG" 2>&1
  done
  codesign -f -s "$identity" --entitlements "$WORK/entitlements.plist" "$APP" >>"$LOG" 2>&1 && codesign -v "$APP" >>"$LOG" 2>&1 || return 1
  # Only the devices the profile covers can run the app.
  local covered="" line udid
  while IFS= read -r line; do
    udid="$(printf '%s' "$line" | cut -f3)"
    case ",$P_DEVICES," in
      *",$udid,"*) covered+="$line"$'\n' ;;
      *) echo "Skipping $(printf '%s' "$line" | cut -f2): it is not in that profile (add it with an Apple ID in Xcode)." >&2 ;;
    esac
  done <<< "$DEVICES"
  DEVICES="$covered"
  [ -n "$DEVICES" ] || { echo "That profile covers none of the paired iPhones and iPads." >&2; return 1; }
}
WITH_PUSH=0
if [ "$PUSH" = auto ] && build Taskdesk/Taskdesk.entitlements; then WITH_PUSH=1
else
  if [ "$PUSH" = off ]; then echo "Building without push notifications (TASKDESK_PUSH=off)…" >&2
  else echo "Signing with push notifications failed (a free Apple team cannot use push). Building without notifications…" >&2; fi
  build "" || true
fi
if [ -d "$APP" ]; then :
elif grep -qE "No Accounts|No profiles for|No signing certificate|requires a provisioning profile|Provisioning profile .* doesn't" "$LOG"; then
  echo "Xcode could not sign the app:" >&2; build_errors >&2
  echo "Trying a provisioning profile that is already on this Mac…" >&2
  sign_with_local_profile || { echo "The build failed:" >&2; build_errors >&2; echo "Fix: sign in with your Apple ID in Xcode › Settings › Accounts, then run this again." >&2; exit 1; }
else
  echo "The build failed, nothing was installed:" >&2; build_errors >&2; exit 1
fi
if [ "$WITH_PUSH" = 1 ]; then echo "Built with push notifications (the Taskdesk side needs an APNs key: scripts/push-key.sh)."
else echo "Built without push notifications: the app works, open it to see what needs you (docs/iphone.md, \"Push\")."; fi
# Over the air: an .ipa of the signed app, a manifest and an install page, copied to the server with scp.
ota() {
  local plist="$APP/Info.plist" id version build dir="$WORK/ota"
  id="$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$plist")"
  version="$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$plist")"
  build="$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$plist")"
  mkdir -p "$dir/Payload" && cp -R "$APP" "$dir/Payload/"
  (cd "$dir" && /usr/bin/zip -qry Taskdesk.ipa Payload)
  cat > "$dir/manifest.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>items</key><array><dict>
<key>assets</key><array><dict><key>kind</key><string>software-package</string><key>url</key><string>$OTA_URL/Taskdesk.ipa?b=$build-$(date +%s)</string></dict></array>
<key>metadata</key><dict><key>bundle-identifier</key><string>$id</string><key>bundle-version</key><string>$version</string>
<key>kind</key><string>software</string><key>title</key><string>Taskdesk</string></dict>
</dict></array></dict></plist>
EOF
  cat > "$dir/index.html" <<EOF
<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Taskdesk</title>
<style>body{font:17px -apple-system,system-ui;margin:40px 20px}a{display:inline-block;margin-top:24px;padding:14px 22px;background:#111;color:#fff;border-radius:12px;text-decoration:none}</style></head>
<body><h1>Taskdesk</h1><p>Version $version ($build), built $(date '+%Y-%m-%d %H:%M'). Keep Tailscale on.</p>
<a href="itms-services://?action=download-manifest&amp;url=$OTA_URL/manifest.plist">Install Taskdesk</a>
<p style="color:#666">Updates the app in place; its pairing stays.</p></body></html>
EOF
  scp -q "$dir/Taskdesk.ipa" "$dir/manifest.plist" "$dir/index.html" "${OTA%/}/" </dev/null || return 1
  echo "Uploaded $id $version ($build). On the iPhone open in Safari: $OTA_URL/ and tap Install."
}
if [ -n "$OTA" ]; then ota && exit 0; echo "Could not copy the app to $OTA." >&2; exit 1; fi
pair() {
  case "$PAIR" in
    skip) echo "Kept the app's pairing (TASKDESK_PAIR=skip)." ;;
    local) "$ROOT/scripts/mobile-pair.sh" --device "$1" </dev/null ;;
    *) xcrun devicectl device process launch --device "$1" --terminate-existing --payload-url "$PAIR" "$TASKDESK_BUNDLE_ID" >/dev/null </dev/null \
         && echo "Sent the pairing link to the device. Confirm it in the app." ;;
  esac
}
OK=0
while IFS=$'\t' read -r DEVICE NAME _; do
  [ -n "$DEVICE" ] || continue
  echo "Installing $TASKDESK_BUNDLE_ID on ${NAME}…"
  if xcrun devicectl device install app --device "$DEVICE" "$ROOT/ios/build/Build/Products/Release-iphoneos/Taskdesk.app" </dev/null \
     && pair "$DEVICE"; then OK=$((OK + 1))
  else echo "Could not install on ${NAME}: unlock it and keep it on the same Wi-Fi as this Mac (first time: by cable), then run this again." >&2; fi
done <<< "$DEVICES"
[ "$OK" -gt 0 ] || exit 1
