#!/usr/bin/env bash
# Installs the merge queue (README.md) for the current user as a systemd user service, from this checkout.
# Run it from a clean checkout of the trunk (master), as the user whose gh login merges:
#   scripts/merge-queue/setup.sh          install or update, (re)start
#   scripts/merge-queue/setup.sh --off    stop and disable
# The user needs lingering (loginctl enable-linger <user>, once as root) so the service runs without a login.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
dest="$HOME/.local/share/taskdesk-merge-queue"
unit="$HOME/.config/systemd/user/taskdesk-merge-queue.service"
repo="${MERGE_QUEUE_REPO:-dreamshiftdev/dreamshift}"
trunk="${MERGE_QUEUE_TRUNK:-master}"

if [ "${1:-}" = --off ]; then
  systemctl --user disable --now taskdesk-merge-queue.service 2>/dev/null || true
  echo "merge queue stopped and disabled"; exit 0
fi

if [ -n "$(git -C "$here" status --porcelain -- . 2>/dev/null)" ]; then
  echo "scripts/merge-queue has local changes: run setup from a clean checkout" >&2; exit 1
fi
command -v node >/dev/null && command -v gh >/dev/null || { echo "needs node 22 and gh" >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "gh is not signed in for $USER" >&2; exit 1; }

install -d "$dest" "$(dirname "$unit")"
install -m 0755 "$here/merge-queue.mjs" "$dest/merge-queue.mjs"
install -m 0644 "$here/pr-limit.mjs" "$dest/pr-limit.mjs"
git -C "$here" rev-parse HEAD >"$dest/installed-from" 2>/dev/null || true

for l in "queue|0e8a16|Ready: the merge queue merges it into $trunk" \
         "queue:hotfix|d93f0b|Merge queue: goes first and also while $trunk is red" \
         "queue:blocked|b60205|The merge queue took it out (see its comment)" \
         "merge-queue-status|cccccc|The merge queue's status issue" \
         "merge-queue:pause|b60205|On the status issue: the merge queue merges nothing" \
         "merge-queue:force|fbca04|On the status issue: the merge queue merges while $trunk is red"; do
  IFS='|' read -r name color desc <<<"$l"
  gh label create "$name" --color "$color" --description "$desc" -R "$repo" --force >/dev/null
done

cat >"$unit" <<UNIT
[Unit]
Description=Dreamshift merge queue (scripts/merge-queue)
After=network-online.target

[Service]
ExecStart=$(command -v node) $dest/merge-queue.mjs run
Environment=PATH=$(dirname "$(command -v gh)"):$(dirname "$(command -v git)"):/usr/local/bin:/usr/bin:/bin
Environment=MERGE_QUEUE_REPO=$repo
Environment=MERGE_QUEUE_TRUNK=$trunk
Restart=always
RestartSec=30

[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable taskdesk-merge-queue.service >/dev/null
systemctl --user restart taskdesk-merge-queue.service
echo "merge queue installed from $(cut -c1-8 "$dest/installed-from" 2>/dev/null) and running (journalctl --user -u taskdesk-merge-queue -f)"
