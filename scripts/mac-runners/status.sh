#!/usr/bin/env bash
# Sets the label mac-runner:ready on the merge queue's status issue while one of the team's own Macs
# (self-hosted runner with the label td-mac) is online and idle, and takes it off when none is.
# ios.yml reads the label (no secret needed) and builds on such a Mac, else on GitHub's macos-26.
# Runs every 2 min from a systemd user timer (setup.sh). Reads the runners with GH_RUNNER_ADMIN_TOKEN
# (fine-grained, this repository only, Administration read/write; its own API quota); changes the label with
# the normal gh login, only when the state changes.
set -euo pipefail
repo="${MAC_RUNNERS_REPO:-taskdeskdev/taskdesk}"
issue="${MAC_RUNNERS_ISSUE:-975}"
state="$HOME/.local/state/taskdesk-mac-runners"; mkdir -p "$state"
tok="$(taskdesk secret get GH_RUNNER_ADMIN_TOKEN)"
idle="$(GH_TOKEN="$tok" gh api "repos/$repo/actions/runners" --jq \
  '[.runners[] | select(.status=="online" and .busy==false and ([.labels[].name] | index("td-mac")))] | map(.name) | join(",")')"
want=off; [ -n "$idle" ] && want=ready
printf '%s %s idle=%s\n' "$(date -Is)" "$want" "$idle" >"$state/last"
[ "$(cat "$state/label" 2>/dev/null)" = "$want" ] && exit 0
if [ "$want" = ready ]; then
  gh issue edit "$issue" -R "$repo" --add-label mac-runner:ready >/dev/null
else
  gh issue edit "$issue" -R "$repo" --remove-label mac-runner:ready >/dev/null
fi
echo "$want" >"$state/label"
echo "mac-runner:ready -> $want ($idle)"
