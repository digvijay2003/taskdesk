#!/usr/bin/env bash
# Browser exits (optional): where Dreamshift's server browser appears to be on the internet. Each exit is a local proxy on
# 127.0.0.1 that only the server browser uses (server/browsernet.ts); the service, agents and deploys keep the server's
# own connection. Run as root:
#
#   sudo ./scripts/server/browser-exit.sh wireguard <name> <port> <wireguard.conf>
#       A VPN exit: installs wireproxy (pinned version, SHA-256 checked) and runs the WireGuard config as a SOCKS5
#       proxy on 127.0.0.1:<port> (unit taskdesk-exit-wireproxy@<name>). The config is a normal wg-quick file from
#       your VPN provider ([Interface] PrivateKey, Address, DNS; [Peer] PublicKey, Endpoint, AllowedIPs); it is copied
#       to /etc/taskdesk/exits/<name>.conf (root 0600) with a [Socks5] section added. Delete your copy afterwards.
#   sudo ./scripts/server/browser-exit.sh forward <name> <port>
#       An upstream HTTP proxy with a login (residential or ISP proxy): a small local forwarder on 127.0.0.1:<port>
#       adds the login (unit taskdesk-exit-forward@<name>). Asks for the upstream on the terminal (hidden):
#       http://user:pass@host:port; it goes to /etc/taskdesk/exits/<name>.upstream (root 0600) and nowhere else.
#   sudo ./scripts/server/browser-exit.sh list
#   sudo ./scripts/server/browser-exit.sh remove <name>
#   --dry-run with any of them: show what would change.
#
# <name>: lower-case letters, digits, "-". <port>: a free port; it listens on 127.0.0.1 only.
# The script does not change /etc/taskdesk/env: at the end it prints the lines to add there (an exit is used only once
# Dreamshift names it), for example
#   TASKDESK_BROWSER_PROXY=socks5://127.0.0.1:25344           every site through this exit
#   TASKDESK_BROWSER_EXITS=careful=http://127.0.0.1:25346     named exits sites can be moved to (careful = careful mode)
# SETUP.md "Server browser" explains the routing options (_PROXY_SITES, _PROXY_ROUTES, _PROXY_NAME, _TZ, _LANG).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
parse_dry "$@"
set -- "${ARGS[@]+"${ARGS[@]}"}"
usage() { sed -n '2,/^[^#]/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//'; exit 2; }

# wireproxy (github.com/whyvl/wireproxy): one pinned release, its SHA-256 checked. A newer one: change the version and
# both sums (it must be out for 3 days, CLAUDE.md "Supply chain"; the sums are on the release page as "digest", or
# sha256sum of wireproxy_linux_<arch>.tar.gz).
WIREPROXY_VERSION=v1.1.3
declare -A WIREPROXY_SUM=(
  [amd64]=e88c1d090740373fc606c1bafd81d9a5eadc642cce5667616e20e9d7a444f51c
  [arm64]=370e00bd2167960d1ecd1c3c1439715bbaa94a0a110a2040468670c9af6021b6
)
EXITS=/etc/taskdesk/exits
FORWARDER=/usr/local/lib/taskdesk/proxy-forward.mjs

valid_name() { [[ $1 =~ ^[a-z0-9][a-z0-9-]{0,30}$ ]] || die "name '$1': lower-case letters, digits and -"; }
valid_port() {
  [[ $1 =~ ^[0-9]+$ ]] && [ "$1" -ge 1024 ] && [ "$1" -le 65535 ] || die "port '$1': 1024-65535"
  # Free, unless it is this exit's own unit that listens there.
  if have ss && [ -n "$(ss -Hltn "sport = :$1" 2>/dev/null)" ] && ! grep -qs "127.0.0.1:$1" "$EXITS/$2.conf" "$EXITS/$2.env"; then
    die "port $1 is in use"
  fi
}
restart_unit() {
  systemd_up || { warn "no systemd: $1 not started"; return 0; }
  run systemctl daemon-reload
  run systemctl enable "$1" >/dev/null 2>&1
  run systemctl restart "$1"
  dry || { sleep 1; systemctl is-active -q "$1" && ok "$1 runs" || warn "$1 did not start: journalctl -u $1 -n 30"; }
}

install_wireproxy() {
  local arch tmp tgz
  arch="$(dpkg --print-architecture 2>/dev/null || uname -m)"
  case "$arch" in x86_64) arch=amd64 ;; aarch64) arch=arm64 ;; esac
  [ -n "${WIREPROXY_SUM[$arch]:-}" ] || die "no pinned wireproxy for $arch"
  if [ -x /usr/local/bin/wireproxy ] && /usr/local/bin/wireproxy --version 2>/dev/null | grep -q "${WIREPROXY_VERSION#v}"; then
    ok "wireproxy ${WIREPROXY_VERSION#v}"
    return 0
  fi
  if dry; then echo "    would install wireproxy $WIREPROXY_VERSION ($arch, SHA-256 checked) to /usr/local/bin"; return 0; fi
  tmp="$(mktemp -d)"
  tgz="wireproxy_linux_${arch}.tar.gz"
  curl -fsSL "https://github.com/whyvl/wireproxy/releases/download/${WIREPROXY_VERSION}/${tgz}" -o "$tmp/$tgz"
  echo "${WIREPROXY_SUM[$arch]}  $tmp/$tgz" | sha256sum -c --quiet - || { rm -rf "$tmp"; die "wireproxy download does not match its pinned SHA-256"; }
  tar -xzf "$tmp/$tgz" -C "$tmp" wireproxy
  install -m 0755 -o root -g root "$tmp/wireproxy" /usr/local/bin/wireproxy
  rm -rf "$tmp"
  ok "wireproxy $WIREPROXY_VERSION installed"
}

need_root
cmd="${1:-}"
[ -n "$cmd" ] || usage
shift
case "$cmd" in
  wireguard)
    [ $# = 3 ] || usage
    name="$1" port="$2" src="$3"
    valid_name "$name"
    valid_port "$port" "$name"
    [ -r "$src" ] || die "cannot read $src"
    grep -q '^\[Interface\]' "$src" && grep -q '^\[Peer\]' "$src" || die "$src is not a WireGuard config ([Interface] and [Peer])"
    step "Browser exit $name: WireGuard → SOCKS5 127.0.0.1:$port"
    install_wireproxy
    run install -d -m 0700 -o root -g root "$EXITS"
    # wireproxy reads the wg-quick keys it knows; wg-quick's own hooks (PostUp, Table, ...) mean nothing here and an
    # old [Socks5]/[http] section is replaced by ours.
    awk '
      /^\[(Socks5|http|TCPClientTunnel|TCPServerTunnel|STDIOTunnel)\]/ { skip = 1; next }
      /^\[/ { skip = 0 }
      skip { next }
      /^[[:space:]]*(PreUp|PostUp|PreDown|PostDown|Table|SaveConfig|FwMark)[[:space:]]*=/ { next }
      { print }
    ' "$src" | { cat; printf '\n[Socks5]\nBindAddress = 127.0.0.1:%s\n' "$port"; } | write_file "$EXITS/$name.conf" 0600
    install_copy "$ROOT/deploy/taskdesk-exit-wireproxy@.service" /etc/systemd/system/taskdesk-exit-wireproxy@.service
    restart_unit "taskdesk-exit-wireproxy@$name"
    url="socks5://127.0.0.1:$port"
    ;;
  forward)
    [ $# = 2 ] || usage
    name="$1" port="$2"
    valid_name "$name"
    valid_port "$port" "$name"
    have node || die "node is missing (install-server.sh installs it)"
    step "Browser exit $name: local HTTP proxy 127.0.0.1:$port → upstream proxy"
    run install -d -m 0700 -o root -g root "$EXITS" /usr/local/lib/taskdesk
    run chmod 0755 /usr/local/lib/taskdesk
    install_copy "$ROOT/deploy/proxy-forward.mjs" "$FORWARDER" 0644
    printf '# Written by scripts/server/browser-exit.sh\nLISTEN=127.0.0.1:%s\n' "$port" | write_file "$EXITS/$name.env" 0644
    if [ -s "$EXITS/$name.upstream" ]; then
      ok "$EXITS/$name.upstream exists (remove it and run again to replace it)"
    elif dry; then
      echo "    would ask for the upstream (hidden) and write $EXITS/$name.upstream (0600)"
    else
      [ -t 0 ] || die "the upstream is typed on a terminal (hidden); run it in a terminal"
      read -rsp "  Upstream proxy (http://user:pass@host:port, hidden): " up
      echo
      [[ $up =~ ^https?://[^[:space:]]+:[0-9]+/?$ || $up =~ ^[^[:space:]:]+:[0-9]+:[^[:space:]]+$ ]] || die "that is not http://user:pass@host:port"
      (umask 077 && printf '%s\n' "$up" >"$EXITS/$name.upstream")
      unset up
      ok "$EXITS/$name.upstream (0600)"
    fi
    install_copy "$ROOT/deploy/taskdesk-exit-forward@.service" /etc/systemd/system/taskdesk-exit-forward@.service
    restart_unit "taskdesk-exit-forward@$name"
    url="http://127.0.0.1:$port"
    ;;
  list)
    for f in "$EXITS"/*.conf "$EXITS"/*.env; do
      [ -e "$f" ] || continue
      n="$(basename "${f%.*}")"
      case "$f" in *.conf) u="taskdesk-exit-wireproxy@$n" a="$(sed -n 's/^BindAddress *= *//p' "$f")" s=socks5 ;; *) u="taskdesk-exit-forward@$n" a="$(sed -n 's/^LISTEN=//p' "$f")" s=http ;; esac
      echo "  $n  $s://$a  $(systemctl is-active "$u" 2>/dev/null || true)"
    done
    exit 0
    ;;
  remove)
    [ $# = 1 ] || usage
    valid_name "$1"
    for u in "taskdesk-exit-wireproxy@$1" "taskdesk-exit-forward@$1"; do
      systemd_up && run systemctl disable --now "$u" >/dev/null 2>&1 || true
    done
    run rm -f "$EXITS/$1.conf" "$EXITS/$1.env" "$EXITS/$1.upstream"
    ok "exit $1 removed (take it out of /etc/taskdesk/env too)"
    exit 0
    ;;
  *) usage ;;
esac

cat <<NEXT

  The exit is $url. Dreamshift uses it once /etc/taskdesk/env names it (sudoedit /etc/taskdesk/env), for example:
    TASKDESK_BROWSER_PROXY=$url                 every site of the server browser through it, or
    TASKDESK_BROWSER_EXITS=$name=$url           a named exit sites can be moved to ("careful" = careful mode)
  and, matching the exit's country: TASKDESK_BROWSER_TZ=<Area/City>, TASKDESK_BROWSER_LANG=<lang>.
  Then: sudo systemctl restart taskdesk
NEXT
