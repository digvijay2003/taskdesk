#!/usr/bin/env bash
# Loads the Dreamshift service (launchd job dev.taskdesk.service) again from its plist: install.sh after it wrote it.
#
#   restart-service.sh             now (from a terminal outside Dreamshift)
#   restart-service.sh --detached  from inside the service (its Mac channel or its terminal). A bootout ends every
#                                  process of the job, this script too, and then nobody loads it again: the Mac stays
#                                  offline. So a one-shot launchd job of its own does it, a moment later.
#
# Under the Mac channel the Mac agent (server/macagent.ts) calls --detached only after the server got the result of
# the command that asked for it (install.sh writes $TASKDESK_RESTART_MARK instead of restarting).
set -euo pipefail
LABEL="dev.taskdesk.service"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"
SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"

if [ "${1:-}" = --detached ]; then
  R="dev.taskdesk.restart"
  RP="$HOME/.taskdesk/$R.plist"
  mkdir -p "$HOME/.taskdesk"
  cat > "$RP" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$R</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$SELF</string><string>--after</string><string>2</string></array>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$HOME/.taskdesk/restart.log</string>
  <key>StandardErrorPath</key><string>$HOME/.taskdesk/restart.log</string>
</dict></plist>
PL
  # The one-shot job of the last restart is still loaded (it ran and ended): replace it.
  launchctl bootout "$DOMAIN/$R" 2>/dev/null || true
  for _ in $(seq 1 40); do launchctl print "$DOMAIN/$R" >/dev/null 2>&1 || break; sleep 0.25; done
  launchctl bootstrap "$DOMAIN" "$RP"
  # RunAtLoad alone is not enough on every Mac (electron/launchd.cjs): start the one-shot job explicitly. Without -k a
  # job that launchd already started is left alone, so it never runs twice.
  launchctl kickstart "$DOMAIN/$R" 2>/dev/null || true
  echo "The Dreamshift service restarts in a few seconds (log ~/.taskdesk/restart.log)."
  exit 0
fi

if [ "${1:-}" = --after ]; then
  sleep "${2:-2}"
  echo "$(date '+%F %T') restarting $LABEL"
fi

# bootout returns before launchd has removed the job; a bootstrap right after it fails ("Input/output error")
# and leaves no service. Wait until the job is gone, and retry the bootstrap a few times.
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
for _ in $(seq 1 40); do launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1 || break; sleep 0.25; done
# The job is gone: the one moment the person's folders may move to their Dreamshift names (~/.taskdesk → ~/.dreamshift
# and the others, once; the old names stay links, so this plist and everything else that names them keeps working).
# With the service's own Node (the plist's first argument), else the node on the PATH. A failed move changes nothing:
# the old folders stay in use and the next restart tries again. Off with TASKDESK_MOVE_PATHS=0. docs/dreamshift-paths.md.
if ! launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
  ENGINE="$(dirname "$SELF")/../kit/lib/dreamshift-paths.cjs"
  NODE_BIN="$(/usr/libexec/PlistBuddy -c 'Print :ProgramArguments:0' "$PLIST" 2>/dev/null || true)"
  [ -x "$NODE_BIN" ] || NODE_BIN="$(command -v node || true)"
  if [ -f "$ENGINE" ] && [ -n "$NODE_BIN" ]; then
    "$NODE_BIN" "$ENGINE" person || echo "Some folders were not moved (see above); the old ones stay in use." >&2
  fi
fi
for i in 1 2 3 4 5; do
  launchctl bootstrap "$DOMAIN" "$PLIST" 2>/dev/null && break
  [ "$i" = 5 ] && { echo "Could not load $LABEL. Run: launchctl bootstrap $DOMAIN $PLIST" >&2; exit 1; }
  sleep 1
done
# A loaded job is not always a started one: on some Macs launchd ignores RunAtLoad and KeepAlive (electron/launchd.cjs).
# kickstart without -k starts it only when it is not running.
launchctl kickstart "$DOMAIN/$LABEL" 2>/dev/null || true
for _ in $(seq 1 20); do curl -s -o /dev/null -H 'x-taskdesk: 1' http://127.0.0.1:5270/api/settings && break; sleep 0.5; done
curl -s -o /dev/null -H 'x-taskdesk: 1' http://127.0.0.1:5270/api/settings || launchctl kickstart "$DOMAIN/$LABEL" 2>/dev/null || true
printf '  \033[32m✓\033[0m %s\n' "Service running: http://127.0.0.1:5270"
