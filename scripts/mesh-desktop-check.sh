#!/usr/bin/env bash
# The desktop app on the Dreamshift network, end to end (CI "Desktop app (Linux)", docs/mesh.md): a whole network on this
# machine (mesh/internal/desktopcheck: Headscale, a relay, a stand-in server), then the built app
#   1. joins with an invite link (TASKDESK_JOIN, as a pasted code or a taskdesk://join link does),
#   2. starts again from its saved state and opens the server's page over the network, as the person who joined,
#   3. refuses the same code a second time with a sentence the person understands,
#   4. joins again with another person's code (File › Server › Add Server…, #1112): the old node logs out, the new one comes up
#      in a fresh folder, and after a start again the server sees the second person,
#   5. refuses that used code again while connected, and keeps the connection it had (#1112).
#
#   scripts/mesh-desktop-check.sh <the app's executable>     (needs Go, HEADSCALE_BIN or headscale, a screen: xvfb-run)
set -euo pipefail
APP="$(realpath "$1")"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'exec 9>&- 2>/dev/null || true; kill "$NET" 2>/dev/null || true; rm -rf "$WORK"' EXIT

(cd "$ROOT/mesh" && go build -o "$WORK/desktopcheck" ./internal/desktopcheck)
mkfifo "$WORK/in"
"$WORK/desktopcheck" -codes 1 -bob 1 -policy "$ROOT/deploy/headscale-policy.hujson" <"$WORK/in" >"$WORK/codes" 2>"$WORK/net.log" &
NET=$!
exec 9>"$WORK/in" # keeps the network up until the end
for _ in $(seq 1 240); do [ "$(wc -l <"$WORK/codes")" -ge 2 ] && break; kill -0 "$NET" 2>/dev/null || { cat "$WORK/net.log"; exit 1; }; sleep 0.5; done
CODE="$(sed -n 1p "$WORK/codes")"
BOB="$(sed -n 2p "$WORK/codes")"
[ -n "$CODE" ] && [ -n "$BOB" ] || { echo "No invite link"; cat "$WORK/net.log"; exit 1; }

run() { # run <home> [VAR=value …]: the app once in smoke mode, its output in $WORK/out
  local home="$1"; shift
  set +e
  env -u TASKDESK_URL HOME="$home" XDG_CONFIG_HOME="$home/.config" TASKDESK_SMOKE=1 TASKDESK_SMOKE_SERVICE=1 "$@" \
    timeout 180 "$APP" --no-sandbox >"$WORK/out" 2>&1
  STATUS=$?
  set -e
  grep -E '^\[(smoke|mesh)\]' "$WORK/out" | grep -v '^\[mesh\] [0-9]\{4\}/' || true
}
fail() { echo "FAIL: $*"; cat "$WORK/out"; echo "--- network"; cat "$WORK/net.log"; exit 1; }

echo "1. Join"
run "$WORK/a" TASKDESK_JOIN="$CODE"
[ "$STATUS" = 0 ] && grep -q '^\[smoke\] joined taskdesk.mesh.internal' "$WORK/out" || fail "the join"
grep -q '"mesh"' "$WORK/a/.config/Taskdesk/server.json" || fail "server.json has no mesh entry"
grep -q "key" "$WORK/a/.config/Taskdesk/server.json" && fail "the join key was saved"

echo "2. Start again and open the server over the network"
run "$WORK/a"
[ "$STATUS" = 0 ] && grep -q '^\[smoke\] ok: .*service over the Dreamshift network, "Dreamshift alice@taskdesk.invalid"' "$WORK/out" || fail "the server's page as alice"
grep -q 'from alice@taskdesk.invalid (host taskdesk.mesh.internal)' "$WORK/net.log" || fail "the server did not see alice"

echo "3. The same code again"
run "$WORK/b" TASKDESK_JOIN="$CODE"
[ "$STATUS" != 0 ] && grep -q '^\[smoke\] join failed: The invite link is used up or expired' "$WORK/out" || fail "a used code"
[ -e "$WORK/b/.config/Taskdesk/server.json" ] && fail "a failed join saved a server"

echo "4. Join again as another person (File › Server › Add Server…)"
run "$WORK/a" TASKDESK_JOIN="$BOB"
[ "$STATUS" = 0 ] && grep -q '^\[smoke\] joined taskdesk.mesh.internal' "$WORK/out" || fail "the join as bob"
grep -q '^\[mesh\] old node logged out' "$WORK/out" || fail "alice's node was not logged out"
for j in "$WORK/a/.config/Taskdesk/mesh"/*.join; do [ -e "$j" ] && fail "the join folder was left behind"; done
run "$WORK/a"
[ "$STATUS" = 0 ] && grep -q '^\[smoke\] ok: .*service over the Dreamshift network, "Dreamshift bob@taskdesk.invalid"' "$WORK/out" || fail "the server's page as bob"
grep -q 'from bob@taskdesk.invalid (host taskdesk.mesh.internal)' "$WORK/net.log" || fail "the server did not see bob"

echo "5. A used code while connected: the connection stays"
run "$WORK/a" TASKDESK_JOIN="$BOB"
[ "$STATUS" != 0 ] && grep -q '^\[smoke\] join failed: The invite link is used up or expired.*; the connection of before is still up' "$WORK/out" || fail "a used code cut the connection"
run "$WORK/a"
[ "$STATUS" = 0 ] && grep -q '^\[smoke\] ok: .*service over the Dreamshift network, "Dreamshift bob@taskdesk.invalid"' "$WORK/out" || fail "the server's page as bob after the failed join"

echo "The desktop app joins the Dreamshift network and opens the server over it."
