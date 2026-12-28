#!/usr/bin/env bash
# Run before Ubuntu's unattended upgrade and before each Server Security report.
# Only this script changes the active pins. The shadow scan writes to its own state.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
need_root

DATA="${1:?Dreamshift data directory is required}"
STATE_DIR="${TASKDESK_SECURITY_DIR:-/var/lib/taskdesk-security}"
PINS=/etc/apt/preferences.d/90-taskdesk-security-delay
UPDATES="$STATE_DIR/updates.json"

install -d -m 0755 "$STATE_DIR"
exec 8>"$STATE_DIR/update-pins.lock"
flock -w 150 8

SEC_MODE=off SEC_DELAY_DAYS=3
if [ ! -L "$DATA/security" ]; then
  settings="$(node "$HERE/securitysettings.mjs" shell "$DATA/security/settings.json")"
  eval "$settings"
fi

if [ "$SEC_MODE" = off ]; then
  if [ -f "$PINS" ]; then
    node "$HERE/cooldown.mjs" off --pins "$PINS" --out "$UPDATES"
  fi
else
  node "$HERE/cooldown.mjs" apply --days "$SEC_DELAY_DAYS" --state "$STATE_DIR/first-seen.json" --pins "$PINS" --out "$UPDATES"
fi
