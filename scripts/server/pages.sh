#!/usr/bin/env bash
# Published pages: the public link of a page an agent showed (like Conductor's Publish; server/publish.ts,
# server/pagesd.ts). Run as root on a server with the Dreamshift network (after scripts/server/mesh.sh):
#
#   sudo ./scripts/server/pages.sh               # set up (or repair)
#   sudo ./scripts/server/pages.sh --off         # stop serving published pages (the pages stay on disk)
#   sudo ./scripts/server/pages.sh --dry-run     # show what it would do
#
# Safe to run again. install-server.sh runs it on every deploy once it was set up (/etc/taskdesk/pages.conf).
#  1. The published folder /srv/taskdesk/data/published (the service writes it, taskdesk-pages reads it).
#  2. taskdesk-pages.service on the public address, port TASKDESK_PAGES_PORT (8443), with the network's own Let's
#     Encrypt certificate (Headscale's file for TASKDESK_MESH_HOST, as a systemd credential). Headscale keeps 443.
#  3. ufw (when active): the port open. A cloud firewall in front of the server must allow it too.
#  4. /etc/taskdesk/env: TASKDESK_PUBLISH_URL=https://<mesh host>:<port>, so the app offers Publish; the service restarts.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
parse_dry "$@"
set -- "${ARGS[@]+"${ARGS[@]}"}"
OFF=0
case "${1:-}" in
  "") ;;
  --off) OFF=1 ;;
  -h | --help) sed -n '2,/^[^#]/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//'; exit 0 ;;
  *) die "unknown option $1 (--off, --dry-run)" ;;
esac
need_root

ETC=/etc/taskdesk
ENV_FILE=$ETC/env
SETTINGS=$ETC/pages.conf
DATA=/srv/taskdesk/data
DIR=$DATA/published
UNIT=/etc/systemd/system/taskdesk-pages.service
DROPIN=/etc/systemd/system/taskdesk-pages.service.d/pages.conf

if [ "$OFF" = 1 ]; then
  if systemd_up; then run systemctl disable --now taskdesk-pages.service >/dev/null 2>&1 || true; fi
  set_env "$ENV_FILE" TASKDESK_PUBLISH_URL "" || true
  dry || sed -i '/^TASKDESK_PUBLISH_URL=$/d' "$ENV_FILE"
  dry || rm -f "$SETTINGS"
  if systemd_up; then run systemctl restart taskdesk.service; fi
  ok "published pages are off (the files stay in $DIR)"
  exit 0
fi

# The network's public name: the one its certificate is for.
MESH_HOST="$(sed -n 's/^tls_letsencrypt_hostname: *//p' /etc/headscale/config.yaml 2>/dev/null | tail -1)"
[ -n "$MESH_HOST" ] || die "no Dreamshift network here: run scripts/server/mesh.sh first (published pages use its public name and certificate)"
CERT=/var/lib/headscale/cache/$MESH_HOST
PORT="$(keep_setting "$SETTINGS" TASKDESK_PAGES_PORT 8443)"
{ printf '%s' "$PORT" | grep -Eq '^[0-9]{2,5}$' && [ "$PORT" != 443 ]; } || die "TASKDESK_PAGES_PORT must be a port other than 443 (Headscale has 443)"
write_file "$SETTINGS" 0644 <<<"TASKDESK_PAGES_PORT=$PORT"
# Headscale's own listen address (the public IPv4), else every address.
IP="$(sed -n 's/^listen_addr: *\(.*\):443$/\1/p' /etc/headscale/config.yaml 2>/dev/null | tail -1)"
URL="https://$MESH_HOST:$PORT"

step "1. Published folder"
dry || install -d -m 0750 -o taskdesk -g taskdesk "$DIR"
ok "$DIR"

step "2. taskdesk-pages.service ($URL)"
[ -f "$CERT" ] || warn "no certificate yet at $CERT: Headscale gets it from Let's Encrypt; run this again once the network is up"
install_copy "$ROOT/deploy/taskdesk-pages.service" "$UNIT"
unit_changed=$CHANGED
write_file "$DROPIN" 0644 <<EOF
# Written by scripts/server/pages.sh: where taskdesk-pages listens and its certificate (the network's own).
[Service]
Environment=PAGES_LISTEN=${IP:-0.0.0.0}:$PORT
LoadCredential=cert:$CERT
EOF
[ "$CHANGED" = 1 ] && unit_changed=1
if systemd_up; then
  run systemctl daemon-reload
  run systemctl enable --quiet taskdesk-pages.service
  if [ "$unit_changed" = 1 ] || [ "${RESTART:-0}" = 1 ]; then run systemctl restart taskdesk-pages.service; else run systemctl start taskdesk-pages.service; fi
  ok "taskdesk-pages.service running"
fi

step "3. Firewall"
if have ufw && ufw status 2>/dev/null | grep -q "Status: active"; then
  run ufw allow "$PORT/tcp" comment 'Dreamshift published pages' >/dev/null && ok "$PORT/tcp open"
else
  info "ufw is not active: make sure $PORT/tcp reaches this server"
fi
info "a firewall of the cloud provider in front of the server must allow $PORT/tcp too"

step "4. Dreamshift settings"
if set_env "$ENV_FILE" TASKDESK_PUBLISH_URL "$URL" && systemd_up; then
  run systemctl restart taskdesk.service && ok "taskdesk.service restarted (Publish is on)"
else
  ok "unchanged"
fi
printf '\nPublished pages: %s/p/<key>/\n' "$URL"
