#!/bin/sh
# Copies the Dreamshift network's certificate for the server's own sign-in address (server/signinreturn.ts):
#   signin-cert-copy.sh <Headscale's certificate file> <destination>
# Run by deploy/taskdesk-signin-cert.service as the user headscale (who owns the source anyway), installed by
# scripts/server/mesh.sh as /usr/local/libexec/taskdesk-signin-cert. Exactly one regular file, never through a
# symbolic link (O_NOFOLLOW: dd iflag=nofollow), written next to the destination and moved over it, 0640. The
# destination's folder is headscale:taskdesk 2750, so the copy's group is taskdesk (the service reads it).
set -eu
src="${1:?source}"
dest="${2:?destination}"
if [ -L "$src" ] || [ ! -f "$src" ]; then
  echo "taskdesk-signin-cert: $src is not a regular file (a link is refused)" >&2
  exit 1
fi
# Its own temp file and rename, not lib.sh's write_whole: this runs alone as a copy in /usr/local/libexec (sh, as headscale).
tmp="$(mktemp "$(dirname "$dest")/.cert.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
dd if="$src" of="$tmp" iflag=nofollow status=none
chmod 0640 "$tmp"
mv -f "$tmp" "$dest"
trap - EXIT
