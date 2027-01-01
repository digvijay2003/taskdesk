#!/usr/bin/env bash
# Memory limits for a Dreamshift server (optional; install-server.sh runs it with WITH_LIMITS=1). Run as root:
#
#   sudo ./scripts/server/limits.sh             # write the limits (applies to new processes; see below)
#   sudo ./scripts/server/limits.sh --dry-run   # show what would change
#
# One runaway agent, build or container must not take the machine down: then sshd, tailscaled and Dreamshift itself
# stop answering. These are ceilings, not reservations: each part may use up to its cap, together they may add up to
# more than the RAM. MemoryHigh slows a part down (reclaim) before MemoryMax ends it (OOM inside that part only).
#
# - The server browser (taskdesk-browser.service, every person's Chrome): taskdesk-browser.service.d/50-limits.conf,
#   BROWSER_MEMORY_HIGH / _MAX (default 30% / 40% of the RAM). At the ceiling the kernel ends one Chrome process (a
#   tab), not the unit (OOMPolicy=continue in its unit file).
# - taskdesk.service (the service, the server browser host is separate, and single-user agents, which run inside the
#   service): taskdesk.service.d/50-limits.conf, TASKDESK_MEMORY_HIGH / _MAX (default 55% / 65% of the RAM), plus
#   NODE_OPTIONS=--max-old-space-size (NODE_HEAP_MB, default 4096) and VITEST_MAX_WORKERS (VITEST_WORKERS, default 4)
#   for the agents' builds and tests.
# - Agents of several people (multiplayer: one transient unit td-task-*/td-term-* per task, made by taskdesk-as):
#   all in taskdesk-agents.slice, AGENTS_MEMORY_HIGH / _MAX (default 55% / 65%), through the prefix drop-in
#   /etc/systemd/system/td-.service.d/50-slice.conf. Only units started after this run move into the slice.
# - Docker containers of the system daemon: taskdesk-docker.slice, DOCKER_MEMORY_HIGH / _MAX (default 40% / 50%), via
#   "cgroup-parent" in /etc/docker/daemon.json. The same file gets safe defaults when they are not set yet: published
#   ports on 127.0.0.1 (Docker bypasses ufw), rotated logs, a large pool of small networks (many compose projects),
#   live-restore (not on a Swarm node). Existing keys are never overwritten. Docker restarts only when the file changed
#   (live-restore keeps the containers running).
# - Each person's own user slice (rootless Docker, lingering user services): user-<uid>.slice.d for every td-* user,
#   PERSON_MEMORY_HIGH / _MAX (default 40% / 50%). add-person.sh runs this script again for a new person.
#
# Values: a size systemd takes ("16G", "800M") or a share of the RAM ("60%"). SKIP_DOCKER=1 leaves Docker alone.
# taskdesk.service picks up its new limit at its next restart (install-server.sh restarts it when a drop-in changed).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
parse_dry "$@"
set -- "${ARGS[@]+"${ARGS[@]}"}"
[ $# = 0 ] || { sed -n '2,/^[^#]/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//'; exit 2; }
need_root

TD_HIGH="$(mem_share "${TASKDESK_MEMORY_HIGH:-55%}")"
TD_MAX="$(mem_share "${TASKDESK_MEMORY_MAX:-65%}")"
AG_HIGH="$(mem_share "${AGENTS_MEMORY_HIGH:-55%}")"
AG_MAX="$(mem_share "${AGENTS_MEMORY_MAX:-65%}")"
DK_HIGH="$(mem_share "${DOCKER_MEMORY_HIGH:-40%}")"
DK_MAX="$(mem_share "${DOCKER_MEMORY_MAX:-50%}")"
BR_HIGH="$(mem_share "${BROWSER_MEMORY_HIGH:-30%}")"
BR_MAX="$(mem_share "${BROWSER_MEMORY_MAX:-40%}")"
PS_HIGH="$(mem_share "${PERSON_MEMORY_HIGH:-40%}")"
PS_MAX="$(mem_share "${PERSON_MEMORY_MAX:-50%}")"
NODE_HEAP_MB="${NODE_HEAP_MB:-4096}"
VITEST_WORKERS="${VITEST_WORKERS:-4}"
reload=0

step "Dreamshift service"
write_file /etc/systemd/system/taskdesk.service.d/50-limits.conf <<EOF
# Written by Taskdesk's scripts/server/limits.sh: memory ceiling for the service and the agents it runs itself, and
# guardrails for the agents' builds and tests.
[Service]
Environment=NODE_OPTIONS=--max-old-space-size=$NODE_HEAP_MB
Environment=VITEST_MAX_WORKERS=$VITEST_WORKERS VITEST_MAX_THREADS=$VITEST_WORKERS VITEST_MAX_FORKS=$VITEST_WORKERS
MemoryAccounting=yes
MemoryHigh=$TD_HIGH
MemoryMax=$TD_MAX
EOF
changed && reload=1
ok "taskdesk.service: MemoryHigh $TD_HIGH, MemoryMax $TD_MAX (from its next restart)"

step "Server browser"
write_file /etc/systemd/system/taskdesk-browser.service.d/50-limits.conf <<EOF
# Written by Taskdesk's scripts/server/limits.sh: memory ceiling for every person's Chrome in the server browser.
[Service]
MemoryAccounting=yes
MemoryHigh=$BR_HIGH
MemoryMax=$BR_MAX
EOF
changed && reload=1
ok "taskdesk-browser.service: MemoryHigh $BR_HIGH, MemoryMax $BR_MAX (applies after the reload, no restart)"

step "Agents of several people (td-* units)"
write_file /etc/systemd/system/taskdesk-agents.slice <<EOF
# Written by Taskdesk's scripts/server/limits.sh: every unit taskdesk-as starts (td-task-*, td-term-*, ...).
[Unit]
Description=Dreamshift agents of all people
Before=slices.target

[Slice]
MemoryAccounting=yes
MemoryHigh=$AG_HIGH
MemoryMax=$AG_MAX
EOF
changed && reload=1
# A prefix drop-in: applies to every unit whose name starts with "td-", the transient ones of taskdesk-as too.
write_file /etc/systemd/system/td-.service.d/50-slice.conf <<'EOF'
# Written by Taskdesk's scripts/server/limits.sh
[Service]
Slice=taskdesk-agents.slice
EOF
changed && reload=1
ok "taskdesk-agents.slice: MemoryHigh $AG_HIGH, MemoryMax $AG_MAX (new td-* units)"

step "Docker"
if [ "${SKIP_DOCKER:-0}" = 1 ]; then
  warn "skipped (SKIP_DOCKER=1)"
elif ! have docker; then
  info "Docker is not installed"
else
  write_file /etc/systemd/system/taskdesk-docker.slice <<EOF
# Written by Taskdesk's scripts/server/limits.sh: all containers of the system Docker daemon.
[Unit]
Description=Docker containers (Dreamshift server)
Before=slices.target

[Slice]
MemoryAccounting=yes
MemoryHigh=$DK_HIGH
MemoryMax=$DK_MAX
EOF
  slice_changed=$CHANGED
  [ "$slice_changed" = 1 ] && reload=1
  DJ="${DOCKER_DAEMON_JSON:-/etc/docker/daemon.json}" # the override is for tests
  cur='{}'
  if [ -s "$DJ" ]; then cur="$(cat "$DJ")"; fi
  printf '%s' "$cur" | jq -e 'type == "object"' >/dev/null 2>&1 || die "$DJ is not a JSON object: fix it first"
  swarm="$(docker info --format '{{.Swarm.LocalNodeState}}' 2>/dev/null || true)"
  # Our defaults first, the file's own values win (`*`: the right side wins). Docker does not start with max-size and
  # max-file on a log driver that has no such options (journald, syslog), nor with live-restore on a Swarm node.
  printf '%s' "$cur" | jq --indent 2 --arg swarm "$swarm" '(."log-driver" // "local") as $driver | ({
      "log-driver": "local",
      "log-opts": { "max-size": "20m", "max-file": "5" },
      "default-address-pools": [ { "base": "172.20.0.0/14", "size": 24 } ],
      "ip": "127.0.0.1",
      "live-restore": true,
      "cgroup-parent": "taskdesk-docker.slice"
    }
    | if $driver == "local" or $driver == "json-file" then . else del(."log-opts") end
    | if $swarm == "" or $swarm == "inactive" then . else del(."live-restore") end) * .' | write_file "$DJ"
  daemon_changed=$CHANGED
  if systemd_up && have docker && { [ "$daemon_changed" = 1 ] || [ "$slice_changed" = 1 ]; }; then
    run systemctl daemon-reload
    run systemctl restart docker
  fi
  cg="$(jq -r '."cgroup-parent" // empty' "$DJ" 2>/dev/null || true)"
  dip="$(jq -r '.ip // empty' "$DJ" 2>/dev/null || true)"
  [ -z "$dip" ] || [ "$dip" = 127.0.0.1 ] || dry || warn "$DJ has \"ip\": \"$dip\": published ports bypass ufw on that address"
  [ "$cg" = taskdesk-docker.slice ] || dry || warn "$DJ has cgroup-parent \"$cg\": containers are not in taskdesk-docker.slice"
  ok "taskdesk-docker.slice: MemoryHigh $DK_HIGH, MemoryMax $DK_MAX; ports on 127.0.0.1 unless a compose file names an address"
fi

step "Each person's user slice"
n=0
for h in /home/td-*; do
  [ -d "$h" ] || continue
  u="$(basename "$h")"
  uid="$(id -u "$u" 2>/dev/null)" || continue
  write_file "/etc/systemd/system/user-$uid.slice.d/50-taskdesk.conf" <<EOF
# Written by Taskdesk's scripts/server/limits.sh: $u's own services (rootless Docker, lingering user units).
[Slice]
MemoryAccounting=yes
MemoryHigh=$PS_HIGH
MemoryMax=$PS_MAX
TasksMax=16384
EOF
  changed && reload=1
  n=$((n + 1))
done
ok "$n td-* user(s): MemoryHigh $PS_HIGH, MemoryMax $PS_MAX each"

if [ "$reload" = 1 ] && systemd_up; then run systemctl daemon-reload; fi
