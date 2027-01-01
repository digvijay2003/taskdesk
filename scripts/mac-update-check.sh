#!/bin/bash
# The Mac app's update, for real, on a macOS runner (.github/workflows/mac-update.yml): installs a published app from
# its dmg into /Applications, sets the update channel, lets the app find and download its update (Squirrel.Mac), quits
# it and checks what a person's Mac needs:
#   1. ShipIt installs it: "Installation completed successfully", never "App Still Running" (#926), and nothing starts
#      the app again while ShipIt swaps the bundle (a start then shows macOS's "Dreamshift is damaged" dialog);
#   2. the installed app is the new version, and every piece of code in it is valid: `codesign --verify --deep
#      --strict`, `spctl -a -t exec` (notarized Developer ID), each Mach-O file signed with the hardened runtime by a
#      Developer ID Application certificate, no quarantine flag left inside;
#   3. the new app starts, its service answers, and it quits again.
#
#   scripts/mac-update-check.sh <from-tag> <channel> [--update-now] [--mesh] [--expect <version>]
#
# <from-tag>: what is installed first, its release's Taskdesk-<arch>.dmg: `previous` (the build before the channel's
# newest), `edge`, `beta` or `stable` (that channel's build now; desktop-beta / desktop-stable say the same), a release
# (desktop-edge, vX.Y.Z-beta.N, vX.Y.Z, a desktop-v<version> from before) or a build desktop-v<version> (the release
# that carries it). Releases are picked as in the desktop smoke test (desktop-smoke-lib.mjs selectReleasePair).
# <channel>: stable, beta or edge (the channel file the app reads, ~/.taskdesk/update-channel: a channel switch in
# Settings › Maintenance writes the same file). --expect <version>: the build it must end on; without it, the channel's
# newest build as that app looks for it (no newer one: the check only verifies the app as is). An app from before the
# v… releases carried the desktop files reads the old way (desktop-v releases, the pointers desktop-beta /
# desktop-stable, which name the bridge until 2027-03-31), so it is expected to end there.
# --update-now: the app installs through its own menu item Update Now (⇧U: quitAndInstall; ShipIt starts
# the new app afterwards), not by a plain quit. --mesh: the app is set to a Dreamshift network server (a fake one: its
# helper never connects), and the moment the quit stops the helper, another program takes the helper's port. Before the
# fix (#926, #929) any network check during the quit then moved the app to another port and started it again; a "from"
# build without the fix (no `portPlan` in its mesh.cjs) is reported as known failing, not as a failure.
# Needs `gh` (GH_TOKEN), runs only on macOS, changes /Applications and ~/.taskdesk: a CI runner, not a person's Mac.
set -euo pipefail

FROM="${1:?from tag}"
CHANNEL="${2:?channel}"
shift 2
EXPECT=""
UPDATE_NOW=0
MESH=0
while [ $# -gt 0 ]; do
  case "$1" in
    --update-now) UPDATE_NOW=1 ;;
    --mesh) MESH=1 ;;
    --expect) EXPECT="${2:?version}"; shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
  shift
done
REPO="${GITHUB_REPOSITORY:-dreamshiftdev/dreamshift}"
APP=/Applications/Taskdesk.app
ID=dev.taskdesk.app
CACHE="$HOME/Library/Caches/$ID.ShipIt"
ARCH=$([ "$(uname -m)" = arm64 ] && echo arm64 || echo x64)
WORK=$(mktemp -d)
APPLOG="$WORK/app.log" # the app's own stdout and stderr: its updater logs there ("[update] ...")
KNOWN=""
HOLDER=""
fail() {
  [ -n "$HOLDER" ] && kill "$HOLDER" 2>/dev/null
  if [ -n "$KNOWN" ]; then
    echo "::warning::known failing before the fix ($KNOWN): $*"
    exit 0
  fi
  echo "FAIL: $*" >&2
  [ -s "$APPLOG" ] && { echo "--- the app's output (last 60 lines)"; tail -60 "$APPLOG"; } >&2
  exit 1
}
ok() { echo "ok: $*"; }
[ "$(uname)" = Darwin ] || fail "macOS only"

ROOT=$(cd "$(dirname "$0")/.." && pwd)
num() { sort -t. -k1,1n -k2,2n -k3,3n; }
# "<target release> <its build> <kind> <previous release> <its build> <kind>" for a channel (and an explicit release).
pick() {
  node "$ROOT/scripts/desktop-smoke.mjs" --resolve-only --platform darwin --arch "$ARCH" --channel "$1" ${2:+--tag "$2"} |
    node -e 'let d = ""; process.stdin.on("data", (x) => (d += x)).on("end", () => {
      const { target: t, previous: p } = JSON.parse(d);
      console.log([t.tag, t.technical, t.kind, p?.tag ?? "", p?.technical ?? "", p?.kind ?? ""].join(" "));
    })'
}
# COMPAT-UNTIL 2027-04-01: apps before 0.5.0-beta.1 that read desktop-v<version> and the pointer releases (electron/updater.cjs LEGACY_UNTIL)
# The old way, for an app from before (the releases list and the pointers, as its updater.cjs read them).
tagOf() {
  gh release view "$1" -R "$REPO" --json body -q .body | sed -n 's/.*<!-- desktop: \(desktop-v[0-9.]*\) -->.*/\1/p' | head -1
}
legacyNewest() {
  gh api "repos/$REPO/releases?per_page=100" -q ".[] | select(.draft | not) | select(.prerelease | not) | select(.tag_name | test(\"^desktop-v[0-9]+\\\\.[0-9]+\\\\.[0-9]+$\")) | select([.assets[].name] | (index(\"Taskdesk-darwin-$ARCH.zip\") and index(\"RELEASES-darwin-$ARCH.json\"))) | .tag_name" |
    sed 's/^desktop-v//' | num | tail -1
}
case "$FROM" in desktop-stable) FROM=stable ;; desktop-beta) FROM=beta ;; esac
case "$CHANNEL" in edge|beta|stable) ;; *) fail "unknown channel $CHANNEL" ;; esac
read -r T_TAG T_V _ P_TAG P_V P_KIND <<<"$(pick "$CHANNEL")" || fail "no $CHANNEL build"
case "$FROM" in
  previous) FROM_TAG=$P_TAG FROM_V=$P_V FROM_KIND=$P_KIND ;;
  edge|beta|stable) read -r FROM_TAG FROM_V FROM_KIND _ <<<"$(pick "$FROM")" || true ;;
  *) read -r FROM_TAG FROM_V FROM_KIND _ <<<"$(pick "$CHANNEL" "$FROM")" || true ;;
esac
[ -n "${FROM_TAG:-}" ] || fail "no build for $FROM"
if [ -z "$EXPECT" ]; then
  if [ "$FROM_KIND" = legacy ]; then
    case "$CHANNEL" in
      edge) EXPECT=$(legacyNewest) ;;
      beta) EXPECT=$(printf '%s\n%s\n' "$(tagOf desktop-beta)" "$(tagOf desktop-stable)" | sed 's/^desktop-v//' | num | tail -1) ;;
      stable) EXPECT=$(tagOf desktop-stable | sed 's/^desktop-v//') ;;
    esac
  else
    EXPECT=$T_V
  fi
fi
[ -n "$EXPECT" ] || fail "no $CHANNEL build to expect"
echo "the channel's build: $T_V ($T_TAG)"
# No channel goes back (updater.cjs): an older build on the channel means no update.
newest=$(printf '%s\n%s\n' "$FROM_V" "$EXPECT" | num | tail -1)
UPDATE=$([ "$newest" != "$FROM_V" ] && echo yes || echo no)
echo "from $FROM_V ($FROM: $FROM_TAG), channel $CHANNEL, expect $([ $UPDATE = yes ] && echo "an update to $EXPECT" || echo "no update")"

# 1. Install the dmg like a person (drag to /Applications).
gh release download "$FROM_TAG" -R "$REPO" -p "Taskdesk-$ARCH.dmg" -D "$WORK"
hdiutil attach -nobrowse -readonly -mountpoint "$WORK/mnt" "$WORK/Taskdesk-$ARCH.dmg" >/dev/null
rm -rf "$APP"
ditto "$WORK/mnt/Taskdesk.app" "$APP"
hdiutil detach "$WORK/mnt" >/dev/null
mkdir -p "$HOME/.taskdesk"
echo "$CHANNEL" > "$HOME/.taskdesk/update-channel"
MESH_PORT=47123
SUPPORT="$HOME/Library/Application Support/Taskdesk"
if [ $MESH = 1 ]; then
  # A server on the Dreamshift network (electron/server.cjs writeMesh): 192.0.2.1 is a documentation address, so the
  # helper never connects and the app keeps checking the network, as an offline Mac does.
  mkdir -p "$SUPPORT"
  printf '{"url":"http://127.0.0.1:%s","mesh":{"control":"https://192.0.2.1","target":"taskdesk.mesh.internal:80","port":%s}}\n' "$MESH_PORT" "$MESH_PORT" > "$SUPPORT/server.json"
  grep -q portPlan "$APP/Contents/Resources/app/electron/mesh.cjs" || KNOWN="$FROM_V has no quit guard"
fi
rm -rf "$CACHE"

# The app looks for updates through GitHub's API without a token: 60 calls an hour per address, shared by every job on
# this runner's address. With few left, wait for the reset when it is near (the job has the time).
rate() { curl -fsS https://api.github.com/rate_limit 2>/dev/null | python3 -c 'import json,sys; r=json.load(sys.stdin)["resources"]["core"]; print(r["remaining"], r["reset"])' 2>/dev/null || echo "60 0"; }
read -r LEFT RESET <<<"$(rate)"
if [ "$LEFT" -lt 15 ]; then
  WAIT=$((RESET - $(date +%s) + 5))
  echo "GitHub's API: $LEFT calls left for this address, reset in ${WAIT}s"
  if [ "$WAIT" -gt 0 ] && [ "$WAIT" -le 1500 ]; then sleep "$WAIT"; fi
fi

running() { lsappinfo list 2>/dev/null | grep -c "bundle path=\"$APP\"" || true; }
open -a "$APP" --stdout "$APPLOG" --stderr "$APPLOG"
for _ in $(seq 1 60); do [ "$(running)" -ge 1 ] && break; sleep 1; done
[ "$(running)" -ge 1 ] || fail "the app did not start"
ok "$FROM_V runs"

if [ $UPDATE = yes ]; then
  # The app checks a minute after its start, then every 5 minutes (a check GitHub refuses waits for the next one).
  for _ in $(seq 1 200); do
    ls -d "$CACHE"/update.*/Taskdesk.app >/dev/null 2>&1 && grep -q 'Detected this as an install request' "$CACHE/ShipIt_stderr.log" 2>/dev/null && break
    sleep 5
  done
  if ! grep -q "Detected this as an install request" "$CACHE/ShipIt_stderr.log" 2>/dev/null; then
    # The app asks GitHub's API without a token (60 calls an hour per address); a shared runner's address can be out
    # of them. That says nothing about the app: no verdict, a warning.
    if grep -q "GitHub answered 403" "$APPLOG" 2>/dev/null && ! grep -q "\[update\] new version" "$APPLOG"; then
      [ -n "$HOLDER" ] && kill "$HOLDER" 2>/dev/null
      echo "::warning::no verdict: GitHub's API refused this runner's address (rate limit), so the app could not look for updates"
      exit 0
    fi
    fail "the app did not download and stage an update within 16 min"
  fi
  ok "update downloaded"
  sleep 5
else
  sleep 75
fi

# 2. Quit, and watch that nothing starts the app again until ShipIt is done.
if [ $MESH = 1 ]; then
  # Takes the helper's port as soon as the quit frees it, and holds it for a minute.
  python3 -c '
import socket, sys, time
end = time.time() + 30
while time.time() < end:
    s = socket.socket()
    try:
        s.bind(("127.0.0.1", int(sys.argv[1]))); s.listen(1); print("holding the port", flush=True); time.sleep(60); break
    except OSError:
        s.close(); time.sleep(0.05)
' "$MESH_PORT" &
  HOLDER=$!
fi
if [ $UPDATE_NOW = 1 ]; then
  # Update Now from the app's own menu (Dreamshift › Update Now, ⇧U: with a downloaded update quitAndInstall), as the person does.
  clicked=$(osascript <<'APPLESCRIPT' 2>&1 || true
tell application "System Events"
  tell (first application process whose bundle identifier is "dev.taskdesk.app")
    repeat with mb in menu bar items of menu bar 1
      try
        repeat with mi in menu items of menu 1 of mb
          if name of mi starts with "Update Now" or name of mi starts with "Restart to Update" then
            click mi
            return "clicked"
          end if
        end repeat
      end try
    end repeat
  end tell
end tell
return "none"
APPLESCRIPT
)
  [ "$clicked" = clicked ] || fail "could not pick Update Now in the app's menu: $clicked"
  ok "picked Update Now"
else
  osascript -e "tell application id \"$ID\" to quit" || true
fi
for _ in $(seq 1 60); do [ "$(running)" = 0 ] && break; sleep 0.5; done
[ "$(running)" = 0 ] || fail "the app did not quit"
again=0
done_re='Installation completed|Installation cancelled|Installation error'
# ShipIt on a slow (Intel) runner can take well over a minute to swap the bundle: wait on a clock, not a count.
# Without an update only the restart watch runs: keep it at the old 45 s.
SHIPIT_WAIT=${SHIPIT_WAIT:-240}
if [ $UPDATE = yes ]; then deadline=$((SECONDS + SHIPIT_WAIT)); else deadline=$((SECONDS + 45)); fi
while [ $SECONDS -lt $deadline ]; do
  if [ "$(running)" != 0 ]; then
    # Update Now: ShipIt itself starts the new app once it installed it.
    if [ $UPDATE_NOW = 1 ] && grep -q 'Installation completed' "$CACHE/ShipIt_stderr.log" 2>/dev/null; then break; fi
    again=1
  fi
  if [ $UPDATE = yes ] && [ $UPDATE_NOW = 0 ] && grep -qE "$done_re" "$CACHE/ShipIt_stderr.log" 2>/dev/null; then break; fi
  sleep 0.5
done
[ -n "$HOLDER" ] && kill "$HOLDER" 2>/dev/null
HOLDER=
if [ $UPDATE = yes ]; then
  echo "--- ShipIt"; cat "$CACHE/ShipIt_stderr.log" || true; echo "---"
  grep -q 'App Still Running' "$CACHE/ShipIt_stderr.log" && fail "ShipIt gave up: the app was running again (#926)"
  if ! grep -q 'Installation completed successfully' "$CACHE/ShipIt_stderr.log"; then
    pgrep -qx ShipIt && fail "ShipIt was still installing after ${SHIPIT_WAIT}s"
    fail "ShipIt did not install the update"
  fi
  ok "ShipIt installed it"
fi
[ $again = 0 ] || fail "something started the app again while it quit"
ok "nothing started the app again during the quit"
if [ $MESH = 1 ]; then
  saved=$(sed -n 's/.*"port": *\([0-9]*\).*/\1/p' "$SUPPORT/server.json" | head -1)
  [ "$saved" = "$MESH_PORT" ] || fail "the quit moved the app to another port ($saved)"
  ok "the quit kept the helper's port"
fi
KNOWN=""

V=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")
[ "$V" = "$([ $UPDATE = yes ] && echo "$EXPECT" || echo "$FROM_V")" ] || fail "the app is $V"
ok "the app is $V"

# 3. Every piece of code in it is valid.
codesign --verify --deep --strict "$APP" || fail "codesign --verify --deep --strict"
spctl -a -t exec -vv "$APP" 2>&1 | tee "$WORK/spctl"
grep -q 'source=Notarized Developer ID' "$WORK/spctl" || fail "Gatekeeper does not accept the app"
ok "the bundle is sealed and notarized"
n=0
while IFS= read -r -d '' f; do
  head -c 4 "$f" | xxd -p | grep -qE '^(feedfacf|cffaedfe|cafebabe|bebafeca|feedface|cefaedfe)$' || continue
  n=$((n + 1))
  codesign --verify --strict "$f" 2>/dev/null || fail "invalid signature: ${f#$APP/}"
  info=$(codesign -dvv "$f" 2>&1)
  grep -q '^Authority=Developer ID Application' <<<"$info" || fail "not signed with Developer ID: ${f#$APP/}"
  grep -qE 'flags=0x[0-9a-f]*\(.*runtime' <<<"$info" || fail "no hardened runtime: ${f#$APP/}"
done < <(find "$APP/Contents" -type f -perm -u+x -print0)
[ $n -gt 10 ] || fail "found only $n executables"
ok "$n executables: each signed with Developer ID and the hardened runtime"
if grep -q com.apple.quarantine <<<"$(xattr -r -l "$APP" 2>/dev/null)"; then fail "a quarantine flag inside the app"; fi
ok "no quarantine flag inside"

# 4. The new app starts, its service answers, it quits.
open -a "$APP"
for _ in $(seq 1 60); do [ "$(running)" -ge 1 ] && break; sleep 1; done
[ "$(running)" -ge 1 ] || fail "the updated app did not start"
if [ $MESH = 0 ]; then
  for _ in $(seq 1 90); do curl -fsS -m 3 -H 'x-taskdesk: 1' http://127.0.0.1:5270/api/version >/dev/null 2>&1 && break; sleep 2; done
  curl -fsS -m 3 -H 'x-taskdesk: 1' http://127.0.0.1:5270/api/version || fail "the app's service does not answer"
  echo
fi
osascript -e "tell application id \"$ID\" to quit" || true
ok "the updated app runs$([ $MESH = 0 ] && echo " and its service answers")"
rm -rf "$WORK"
