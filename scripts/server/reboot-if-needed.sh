#!/usr/bin/env bash
# Reboots the server when updates need it, but only in a quiet window and only when nothing works. Installed by
# scripts/server/auto-reboot.sh to /usr/local/sbin/taskdesk-reboot-if-needed; taskdesk-reboot.timer runs it every
# 10 minutes.
#
#   sudo taskdesk-reboot-if-needed                     # what the timer runs
#   sudo taskdesk-reboot-if-needed --dry-run           # decide and print, never reboot, write no state
#   sudo taskdesk-reboot-if-needed --dry-run --pretend-required --ignore-window   # test the checks now
#   sudo taskdesk-reboot-if-needed --status            # the last decision
#
# Reboots only if ALL of these hold:
#   - /var/run/reboot-required exists (unattended-upgrades installed a kernel, libc, ... that needs it)
#   - now is inside REBOOT_WINDOW (the server's local time)
#   - no Dreamshift task works: no task in tasks.json with status "working" or busy (a turn in progress), and no
#     td-task-* unit active (agents of several people). If tasks.json cannot be read: no `claude` process of the
#     taskdesk or td-* users at all.
#   - nobody is on the machine: no SSH or console login used within REBOOT_IDLE_MINUTES, no Dreamshift terminal
#     (td-term-* units), no remote desktop connection (port 3389)
# Anything it cannot check counts as busy. Dreamshift resumes busy tasks after its start anyway; this only keeps a
# reboot from cutting a turn short. Settings: /etc/taskdesk/reboot.env.
set -uo pipefail
CONF="${REBOOT_CONF:-/etc/taskdesk/reboot.env}"
STATE="${REBOOT_STATE:-/var/lib/taskdesk-reboot}"
REBOOT_AUTO=1
REBOOT_WINDOW="04:00-06:00"
REBOOT_IDLE_MINUTES=120
# Environment overrides for tests.
TASKS_FILE="${TASKS_FILE:-/srv/taskdesk/data/tasks.json}"
TASK_UNITS="${TASK_UNITS:-td-task-*}"
# shellcheck disable=SC1090
[ -f "$CONF" ] && . "$CONF"

DRY=0 PRETEND=0 IGNORE_WINDOW=0
for a in "$@"; do
  case "$a" in
    --dry-run | -n) DRY=1 ;;
    --pretend-required) PRETEND=1 ;;
    --ignore-window) IGNORE_WINDOW=1 ;;
    --status) cat "$STATE/status.json" 2>/dev/null || echo "no decision yet"; exit 0 ;;
    -h | --help) sed -n '2,/^[^#]/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option $a" >&2; exit 2 ;;
  esac
done
[ "$DRY" = 1 ] || [ "$(id -u)" = 0 ] || { echo "Run as root: sudo $0 $*" >&2; exit 2; }
if [ "$PRETEND" = 1 ] && [ "$DRY" = 0 ]; then echo "--pretend-required only with --dry-run" >&2; exit 2; fi

now=$(date +%s)
[ "$DRY" = 1 ] || install -d -m 0755 "$STATE"
required=0
[ -f /var/run/reboot-required ] && required=1
[ "$PRETEND" = 1 ] && required=1
pkgs="$(tr '\n' ' ' 2>/dev/null </var/run/reboot-required.pkgs | sed 's/ *$//')"

# When the reboot first became due (every package that needs one rewrites the flag file, so its mtime moves).
due_since=""
if [ "$required" = 1 ]; then
  due_since="$(cat "$STATE/due-since" 2>/dev/null)"
  [[ $due_since =~ ^[0-9]+$ ]] || due_since="$(stat -c %Y /var/run/reboot-required 2>/dev/null || echo "$now")"
  [ "$DRY" = 1 ] || echo "$due_since" >"$STATE/due-since"
else
  [ "$DRY" = 1 ] || rm -f "$STATE/due-since"
fi

in_window() { # "HH:MM-HH:MM", may wrap past midnight
  local s="${REBOOT_WINDOW%-*}" e="${REBOOT_WINDOW#*-}" n
  n=$((10#$(date +%H%M)))
  s=$((10#${s/:/}))
  e=$((10#${e/:/}))
  if [ "$s" -le "$e" ]; then [ "$n" -ge "$s" ] && [ "$n" -lt "$e" ]; else [ "$n" -ge "$s" ] || [ "$n" -lt "$e" ]; fi
}

busy=() # reasons not to reboot now
# ---- Dreamshift ---------------------------------------------------------------------------------------------------
tasks="$(python3 -I - "$TASKS_FILE" <<'EOF' 2>/dev/null
import json, sys
t = json.load(open(sys.argv[1]))
assert isinstance(t, list)
w = [x.get("id", "?")[:8] for x in t if x.get("status") != "archived" and (x.get("status") == "working" or x.get("busy"))]
print(" ".join(w) if w else "-")
EOF
)"
if [ -n "$tasks" ]; then
  [ "$tasks" = "-" ] || busy+=("Dreamshift tasks working: $tasks")
else
  echo "cannot read $TASKS_FILE, falling back to the process check" >&2
  procs="$(ps -eo user:32=,comm= | awk '$2=="claude" && ($1=="taskdesk" || $1 ~ /^td-/) {print $1}' | sort | uniq -c | xargs)"
  [ -z "$procs" ] || busy+=("claude processes: $procs")
fi
units="$(systemctl list-units --no-legend --plain --state=active "$TASK_UNITS" 2>/dev/null | awk '{print $1}' | xargs)"
[ -z "$units" ] || busy+=("task units active: $units")

# ---- People on the machine --------------------------------------------------------------------------------------
if ! w_out="$(who 2>/dev/null)"; then busy+=("who failed"); fi
while read -r user tty _; do
  [ -n "${tty:-}" ] && [ -e "/dev/$tty" ] || continue
  a=$(stat -c %X "/dev/$tty")
  m=$(stat -c %Y "/dev/$tty")
  last=$((a > m ? a : m))
  idle=$(((now - last) / 60))
  [ "$idle" -ge "$REBOOT_IDLE_MINUTES" ] || busy+=("login $user on $tty (idle ${idle} min)")
done <<<"${w_out:-}"
terms="$(systemctl list-units --no-legend --plain --state=active 'td-term-*' 2>/dev/null | awk '{print $1}' | xargs)"
[ -z "$terms" ] || busy+=("Dreamshift terminals open: $terms")
rdp="$(ss -Htn state established '( sport = :3389 )' 2>/dev/null | wc -l)"
[ "$rdp" = 0 ] || busy+=("remote desktop connections: $rdp")

# ---- Decision ---------------------------------------------------------------------------------------------------
if [ "$required" = 0 ]; then decision=none reason="no reboot required"
elif [ "$REBOOT_AUTO" != 1 ]; then decision=off reason="REBOOT_AUTO=$REBOOT_AUTO in $CONF"
elif [ "$IGNORE_WINDOW" = 0 ] && ! in_window; then decision=wait reason="outside the window $REBOOT_WINDOW"
elif [ "${#busy[@]}" -gt 0 ]; then decision=blocked reason="$(printf '%s; ' "${busy[@]}" | sed 's/; $//')"
else decision=reboot reason="nothing works, inside the window"
fi
[ "$DRY" = 1 ] && [ "$decision" = reboot ] && decision=would-reboot

status="$(D="$decision" R="$reason" Q="$required" S="$due_since" P="$pkgs" W="$REBOOT_WINDOW" A="$REBOOT_AUTO" N="$now" python3 -I -c '
import json, os
e = os.environ
print(json.dumps({"checked_at": int(e["N"]), "decision": e["D"], "reason": e["R"], "required": e["Q"] == "1",
  "due_since": int(e["S"]) if e["S"] else None, "packages": e["P"], "window": e["W"], "auto": e["A"] == "1"}))')"
echo "$(date '+%F %T') $decision: $reason${pkgs:+ (packages: $pkgs)}"
if [ "$DRY" = 1 ]; then echo "$status"; exit 0; fi
# Its own temp file and rename, not lib.sh's write_whole: this runs alone as a copy in /usr/local/sbin.
printf '%s\n' "$status" >"$STATE/status.json.tmp" && mv "$STATE/status.json.tmp" "$STATE/status.json"
if [ "$decision" = reboot ]; then
  echo "$now" >"$STATE/last-reboot"
  logger -t taskdesk-reboot "rebooting for updates (${pkgs:-reboot-required}), due since $(date -d "@$due_since" '+%F %T')"
  systemctl reboot
fi
