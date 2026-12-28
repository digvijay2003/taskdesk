#!/usr/bin/env bash
# Restarts the background service after a change in server/. Working tasks resume by themselves.
set -euo pipefail
if [ "$(uname)" = Linux ]; then
  # Server mode runs the deployed copy in /srv/taskdesk/app, not this checkout: a restart would not load your
  # change, and only merged code goes live (CLAUDE.md). Test on a second instance, deploy with update-server.sh.
  cat >&2 <<'EOF2'
On a server the service runs the deployed copy, not this checkout.
  Try a change:  env -u TASKDESK_SOCKET -u TASKDESK_ADMIN_SOCKET TASKDESK_DATA=/tmp/td-test TASKDESK_PORT=5271 node server/index.ts
  Go live:       merge the PR, then sudo /opt/taskdesk-deploy/scripts/update-server.sh
EOF2
  exit 1
fi
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if ! grep -qF "<string>$ROOT/server/index.ts</string>" "$HOME/Library/LaunchAgents/dev.taskdesk.service.plist" 2>/dev/null; then
  # The service runs its own copy (~/.taskdesk/app, merged code only), not this checkout: a restart would not load
  # your change. Same as on a server.
  cat >&2 <<'EOF2'
The service runs Dreamshift's own copy (~/.taskdesk/app), not this checkout.
  Try a change:  env -u TASKDESK_SOCKET -u TASKDESK_ADMIN_SOCKET TASKDESK_DATA=/tmp/td-test TASKDESK_PORT=5271 node server/index.ts
  Go live:       merge the PR; the Mac updates within 5 minutes (now: ./scripts/update-mac.sh)
  Develop live:  TASKDESK_INSTALL_HERE=1 ./scripts/install.sh (the service then runs this checkout)
EOF2
  exit 1
fi
if [ -n "${TASKDESK_RESTART_MARK:-}" ]; then
  # Through the Mac channel: the Mac agent restarts the service once the server has this command's result.
  mkdir -p "$(dirname "$TASKDESK_RESTART_MARK")"
  printf '%s\n' "$ROOT/scripts/restart-service.sh" > "$TASKDESK_RESTART_MARK"
  echo "The service restarts as soon as the server has this command's result."
  exit 0
fi
launchctl kickstart -k "gui/$(id -u)/dev.taskdesk.service"
for _ in $(seq 1 20); do
  curl -s -o /dev/null -H 'x-taskdesk: 1' http://127.0.0.1:5270/api/settings && { echo "Service is back: http://127.0.0.1:5270"; exit 0; }
  sleep 0.5
done
echo "Service did not come back. See ~/.taskdesk/service.log" >&2
exit 1
