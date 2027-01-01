#!/usr/bin/env bash
# CPU and disk priority on a Dreamshift server. install-server.sh runs it on every install and update (CPU_PRIORITY=0
# skips it). Run as root:
#
#   sudo ./scripts/server/cpu.sh             # write the weights and apply them to what runs now
#   sudo ./scripts/server/cpu.sh --dry-run   # show what would change
#
# The app must stay quick while agents build and test: without weights every agent unit (td-task-*, one per task of
# several people) gets the same CPU share as taskdesk.service, so 30 busy agents leave the app about 3 % of the CPU
# under load. Weights are not limits: they only matter while the CPU or the disk is busy; an idle machine gives
# every part all it asks for.
#
# - taskdesk.service (the app; single-user agents run inside it): CPUWeight/IOWeight TASKDESK_CPU_WEIGHT (1000).
# - taskdesk-browser.service (the server browser the app drives): BROWSER_CPU_WEIGHT (500).
# - Every td-* unit (agents and terminals of several people, through a prefix drop-in): AGENT_CPU_WEIGHT (50).
#
# They are units of system.slice, so the weights compare them with each other (systemd's default is 100); with
# limits.sh the agents' slice taskdesk-agents.slice gets the agents' weight too. They reach running units at once (systemctl set-property --runtime), new units through the drop-ins.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
parse_dry "$@"
set -- "${ARGS[@]+"${ARGS[@]}"}"
[ $# = 0 ] || { sed -n '2,/^[^#]/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//'; exit 2; }
need_root

TD_W="${TASKDESK_CPU_WEIGHT:-1000}"
BR_W="${BROWSER_CPU_WEIGHT:-500}"
AG_W="${AGENT_CPU_WEIGHT:-50}"
for w in "$TD_W" "$BR_W" "$AG_W"; do
  case "$w" in '' | *[!0-9]*) die "weights are numbers from 1 to 10000 (got \"$w\")" ;; esac
  if [ "$w" -lt 1 ] || [ "$w" -gt 10000 ]; then die "weights are numbers from 1 to 10000 (got $w)"; fi
done
reload=0

# weights SECTION WEIGHT: the drop-in's lines.
weights() {
  printf '# Written by Taskdesk'"'"'s scripts/server/cpu.sh: priority under load (not a limit).\n[%s]\nCPUAccounting=yes\nCPUWeight=%s\nIOWeight=%s\n' "$1" "$2" "$2"
}

# now UNIT WEIGHT: the weight for a unit that runs now (no restart).
now() {
  systemd_up || return 0
  systemctl is-active --quiet "$1" 2>/dev/null || return 0
  run systemctl set-property --runtime "$1" "CPUWeight=$2" "IOWeight=$2" || warn "$1: could not set the weight now"
}

step "CPU priority"
write_file /etc/systemd/system/taskdesk.service.d/40-cpu.conf < <(weights Service "$TD_W")
changed && reload=1
write_file /etc/systemd/system/taskdesk-browser.service.d/40-cpu.conf < <(weights Service "$BR_W")
changed && reload=1
# A prefix drop-in: every unit whose name starts with "td-", the transient ones of taskdesk-as too.
write_file /etc/systemd/system/td-.service.d/40-cpu.conf < <(weights Service "$AG_W")
changed && reload=1
# With limits.sh the td-* units live in taskdesk-agents.slice, a sibling of system.slice: that slice gets the agents'
# weight as a whole, so the app keeps its priority there too.
if [ -f /etc/systemd/system/taskdesk-agents.slice ]; then
  write_file /etc/systemd/system/taskdesk-agents.slice.d/40-cpu.conf < <(weights Slice "$AG_W")
  changed && reload=1
fi

if [ "$reload" = 1 ] && systemd_up; then run systemctl daemon-reload; fi

now taskdesk.service "$TD_W"
now taskdesk-browser.service "$BR_W"
if systemd_up; then
  now taskdesk-agents.slice "$AG_W"
  while read -r u; do now "$u" "$AG_W"; done < <(systemctl list-units --plain --no-legend --state=active 'td-*.service' 2>/dev/null | awk '{print $1}')
fi
ok "weights: taskdesk.service $TD_W, browser $BR_W, td-* agents $AG_W (default 100)"
