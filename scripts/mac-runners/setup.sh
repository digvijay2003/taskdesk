#!/usr/bin/env bash
# Installs status.sh (README.md) as a systemd user timer, every 2 min, from this checkout.
#   scripts/mac-runners/setup.sh        install or update
#   scripts/mac-runners/setup.sh --off  stop (and take the label off)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dest="$HOME/.local/share/taskdesk-mac-runners"
units="$HOME/.config/systemd/user"
repo="${MAC_RUNNERS_REPO:-dreamshiftdev/dreamshift}"
if [ "${1:-}" = --off ]; then
  systemctl --user disable --now taskdesk-mac-runners.timer 2>/dev/null || true
  gh issue edit "${MAC_RUNNERS_ISSUE:-975}" -R "$repo" --remove-label mac-runner:ready >/dev/null 2>&1 || true
  rm -f "$HOME/.local/state/taskdesk-mac-runners/label"; echo "stopped"; exit 0
fi
taskdesk secret get GH_RUNNER_ADMIN_TOKEN >/dev/null || { echo "needs the key GH_RUNNER_ADMIN_TOKEN (README.md)" >&2; exit 1; }
gh label create mac-runner:ready --color 0e8a16 --force -R "$repo" \
  --description "On the status issue: a team Mac runner is online and idle; iOS builds there" >/dev/null
install -d "$dest" "$units"
install -m 0755 "$here/status.sh" "$dest/status.sh"
cat >"$units/taskdesk-mac-runners.service" <<UNIT
[Unit]
Description=Dreamshift: label mac-runner:ready while a team Mac runner is idle
[Service]
Type=oneshot
Environment=PATH=$PATH
ExecStart=$dest/status.sh
UNIT
cat >"$units/taskdesk-mac-runners.timer" <<UNIT
[Unit]
Description=Dreamshift: check the team Mac runners every 2 min
[Timer]
OnBootSec=1min
OnUnitActiveSec=2min
[Install]
WantedBy=timers.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now taskdesk-mac-runners.timer
systemctl --user start taskdesk-mac-runners.service
cat "$HOME/.local/state/taskdesk-mac-runners/last"
