#!/usr/bin/env bash
# The optional server scripts copy their commands out of the checkout (auto-reboot.sh, mesh.sh, mesh-first.sh;
# install-server.sh itself updates backup.sh's taskdesk-backup). Updates do not run those scripts again, so
# install-server.sh runs this on every install: each copy that is there gets the deployed version. One that is not there is not installed; timers and settings stay as they are.
# A new install_copy of a command into /usr/local belongs here too.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
# The folder /usr/local is under (tests).
PREFIX="${TASKDESK_COMMANDS_ROOT:-}"

refresh() {  # refresh SOURCE DEST MODE: swapped in by a rename, so a copy that is running is not written over
  local src="$HERE/$1" dest="$PREFIX$2"
  [ -f "$dest" ] || return 0
  cmp -s "$src" "$dest" && return 0
  write_whole "$dest" "$3" <"$src"
  echo "$2 updated"
}

refresh reboot-if-needed.sh /usr/local/sbin/taskdesk-reboot-if-needed 0750
refresh taskdesk-join /usr/local/sbin/taskdesk-join 0755
refresh taskdesk-claim /usr/local/sbin/taskdesk-claim 0755
refresh taskdesk-tailscale /usr/local/bin/taskdesk-tailscale 0755
refresh signin-cert-copy.sh /usr/local/libexec/taskdesk-signin-cert 0755
