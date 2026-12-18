#!/usr/bin/env bash
# Safe automatic reboots for updates (optional; install-server.sh runs it with WITH_AUTO_REBOOT=1). Run as root:
#
#   sudo ./scripts/server/auto-reboot.sh            # install /usr/local/sbin/taskdesk-reboot-if-needed and its timer
#   sudo ./scripts/server/auto-reboot.sh --dry-run  # show what would change
#   sudo ./scripts/server/auto-reboot.sh --remove   # timer off and removed (the settings file stays)
#
# unattended-upgrades never reboots by itself on a Dreamshift server (harden.sh), because agents work overnight. This
# timer checks every 10 minutes and reboots only when /var/run/reboot-required exists, it is inside the window, no
# task works and nobody is logged in (scripts/server/reboot-if-needed.sh has the exact rules).
# Settings: /etc/taskdesk/reboot.env (REBOOT_AUTO=0 turns it off, REBOOT_WINDOW="04:00-06:00" in the server's local
# time, REBOOT_IDLE_MINUTES=120). Check now: sudo taskdesk-reboot-if-needed --dry-run --pretend-required --ignore-window
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
parse_dry "$@"
set -- "${ARGS[@]+"${ARGS[@]}"}"
need_root
BIN=/usr/local/sbin/taskdesk-reboot-if-needed
CONF=/etc/taskdesk/reboot.env

if [ "${1:-}" = --remove ]; then
  step "Automatic reboots: off"
  systemd_up && run systemctl disable --now taskdesk-reboot.timer >/dev/null 2>&1 || true
  run rm -f /etc/systemd/system/taskdesk-reboot.timer /etc/systemd/system/taskdesk-reboot.service "$BIN"
  systemd_up && run systemctl daemon-reload
  ok "removed ($CONF stays)"
  exit 0
fi
[ $# = 0 ] || die "unknown option $1 (--remove, --dry-run)"

step "Automatic reboots for updates"
install_copy "$HERE/reboot-if-needed.sh" "$BIN" 0750
if [ ! -f "$CONF" ]; then
  write_file "$CONF" 0644 <<'CONF'
# Settings of taskdesk-reboot-if-needed (scripts/server/auto-reboot.sh).
# REBOOT_AUTO=0 turns automatic reboots off.
REBOOT_AUTO=1
# The server's local time, "HH:MM-HH:MM", may wrap past midnight. Checked every 10 min.
REBOOT_WINDOW="04:00-06:00"
# A login (SSH, console) counts as active when its terminal saw input or output within this many minutes.
REBOOT_IDLE_MINUTES=120
CONF
fi
u1=0
install_copy "$ROOT/deploy/taskdesk-reboot.service" /etc/systemd/system/taskdesk-reboot.service
changed && u1=1
install_copy "$ROOT/deploy/taskdesk-reboot.timer" /etc/systemd/system/taskdesk-reboot.timer
changed && u1=1
if systemd_up; then
  [ "$u1" = 1 ] && run systemctl daemon-reload
  run systemctl enable --now taskdesk-reboot.timer >/dev/null
fi
ok "taskdesk-reboot.timer every 10 min; settings $CONF; test: sudo taskdesk-reboot-if-needed --dry-run --pretend-required --ignore-window"
