#!/usr/bin/env bash
# Puts a Taskdesk server on your tailnet and makes you its first person. bootstrap.sh runs it after install-server.sh;
# run it alone (as root) to finish a server by hand or to repeat a step:
#
#   sudo ./scripts/server/tailnet.sh               # interactive: prints Tailscale's sign-in link and waits
#   sudo TS_AUTHKEY=tskey-auth-… ./scripts/server/tailnet.sh   # with an auth key (cloud-init, no one at the terminal)
#   sudo ./scripts/server/tailnet.sh --join-only   # step 1 alone (bootstrap.sh joins before it installs)
#   sudo ./scripts/server/tailnet.sh --dry-run     # show what it would do
#
# Safe to run again. What it does, each step skipped when already done:
#  1. `tailscale up --ssh --hostname $TASKDESK_HOSTNAME` (default "taskdesk"), with TS_AUTHKEY when set. Tailscale SSH
#     means you reach the server over the tailnet once public SSH is closed.
#  2. TASKDESK_PUBLIC_HOSTS=<name>.<tailnet>.ts.net in /etc/taskdesk/env (the Host check accepts only that name).
#  3. `tailscale serve --bg --https=443 unix:/run/taskdesk/http.sock`: the web UI on the tailnet, over HTTPS, never public.
#  4. The tailnet user who owns this machine becomes the first person (admin): scripts/add-person.sh <id> --login <login>.
#     The id is the login's part before "@" (lower case, letters, digits and "-"). TASKDESK_OWNER_LOGIN=<login> picks
#     another login, TASKDESK_OWNER_ID=<id> another id. A tagged machine (an auth key with tags) has no owner: then
#     TASKDESK_OWNER_LOGIN is required. TASKDESK_HOSTNAME and TASKDESK_OWNER_LOGIN are kept in /etc/taskdesk/tailnet.conf,
#     so a later run without them (finishing over SSH) uses the same ones.
#  5. install-server.sh again with TASKDESK_MULTIPLAYER=1 (the service may now write the person's home) and a restart.
#  6. The base hardening (scripts/server/harden.sh) unless WITH_HARDEN=0: now that Tailscale SSH is on, key-only SSH
#     cannot lock you out.
#  7. The address goes into /etc/taskdesk/motd (shown at every SSH login) and the last line printed:
#     "Open https://<name>.<tailnet>.ts.net/ on a device in your tailnet". The welcome tour there does the rest.
#
# Without TS_AUTHKEY and without a terminal (cloud-init with no key) it writes the next step into the motd and exits 0.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
parse_dry "$@"
set -- "${ARGS[@]+"${ARGS[@]}"}"
JOIN_ONLY=0
case "${1:-}" in
  "") ;;
  --join-only) JOIN_ONLY=1 ;;
  -h | --help) sed -n '2,28p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) die "unknown option $1 (--join-only, --dry-run)" ;;
esac
need_root

ETC=/etc/taskdesk
ENV_FILE=$ETC/env
MOTD=$ETC/motd
SOCK=/run/taskdesk/http.sock
# The bootstrap's settings stay for a later run over SSH (no key at install: this script then finishes the setup).
SETTINGS=$ETC/tailnet.conf
HOSTNAME_WANT="$(keep_setting "$SETTINGS" TASKDESK_HOSTNAME taskdesk)"
TASKDESK_OWNER_LOGIN="$(keep_setting "$SETTINGS" TASKDESK_OWNER_LOGIN '')"
DEPLOY_DIR="${TASKDESK_DEPLOY_DIR:-$ROOT}"

motd() {  # motd <text>: what an SSH login shows (update-motd.d/90-taskdesk prints the file).
  if dry; then printf '    would write %s: %s\n' "$MOTD" "$*"; return 0; fi
  install -d -m 0700 "$ETC"
  printf '%s\n' "$@" >"$MOTD"
  chmod 0644 "$MOTD"
}

have tailscale || die "Tailscale is not installed: run scripts/install-server.sh first (or https://tailscale.com/download/linux)"
have jq || die "jq is missing: apt-get install -y jq"

ts_state() { tailscale status --json 2>/dev/null | jq -r '.BackendState // "NoState"' 2>/dev/null || echo NoState; }

step "1. Tailscale"
if [ "$(ts_state)" = Running ]; then
  ok "already on the tailnet ($(tailscale ip -4 2>/dev/null | head -1))"
  # Tailscale SSH on (also when someone ran a plain `tailscale up` before).
  if [ "$(tailscale debug prefs 2>/dev/null | jq -r '.RunSSH // false' 2>/dev/null || echo false)" != true ]; then
    run tailscale set --ssh && ok "Tailscale SSH on"
  fi
elif [ -n "${TS_AUTHKEY:-}" ]; then
  # The key goes to tailscale through a file, not the command line (ps would show it).
  if dry; then
    printf '    would run: tailscale up --ssh --hostname %s --auth-key file:<key>\n' "$HOSTNAME_WANT"
  else
    keyf="$(mktemp)"
    chmod 600 "$keyf"
    printf '%s' "$TS_AUTHKEY" >"$keyf"
    rc=0
    tailscale up --ssh --hostname "$HOSTNAME_WANT" --auth-key "file:$keyf" --timeout 120s || rc=$?
    rm -f "$keyf"
    [ "$rc" = 0 ] || die "tailscale up with the auth key failed (expired, used up, or the tailnet needs device approval / Tailnet Lock signing)"
    ok "joined the tailnet with the auth key"
  fi
elif [ -t 0 ] || [ -t 1 ]; then
  info "Tailscale prints a sign-in link now: open it on any device, sign in, come back."
  run tailscale up --ssh --hostname "$HOSTNAME_WANT"
  ok "joined the tailnet"
else
  motd "Taskdesk is installed. One step left: put it on your tailnet." \
    "  sudo $DEPLOY_DIR/scripts/server/tailnet.sh" \
    "(prints a Tailscale sign-in link; afterwards it shows the address to open)"
  warn "no TS_AUTHKEY and no terminal: run 'sudo $DEPLOY_DIR/scripts/server/tailnet.sh' over SSH to finish"
  exit 0
fi

[ "$JOIN_ONLY" = 1 ] && exit 0

if dry && [ "$(ts_state)" != Running ]; then
  NAME="$HOSTNAME_WANT.tailXXXX.ts.net"
  SELF='{}'
else
  STATUS="$(tailscale status --json)"
  NAME="$(jq -r '.Self.DNSName // empty' <<<"$STATUS" | sed 's/\.$//')"
  [ -n "$NAME" ] || die "Tailscale gave no DNS name for this machine (MagicDNS off? Turn it on in the admin console: DNS)"
  SELF="$STATUS"
fi

step "2. The address Taskdesk answers on"
if set_env "$ENV_FILE" TASKDESK_PUBLIC_HOSTS "$NAME"; then
  ok "TASKDESK_PUBLIC_HOSTS=$NAME"
  NEED_RESTART=1
else
  ok "TASKDESK_PUBLIC_HOSTS=$NAME (unchanged)"
  NEED_RESTART=0
fi

step "3. The web UI on the tailnet (HTTPS, tailnet only)"
if tailscale serve status --json 2>/dev/null | grep -qF "unix:$SOCK"; then
  ok "tailscale serve already passes https://$NAME/ to $SOCK"
else
  run tailscale serve --bg --https=443 "unix:$SOCK"
  ok "tailscale serve https://$NAME/ → $SOCK"
fi

step "4. You, the first person"
LOGIN="${TASKDESK_OWNER_LOGIN:-}"
DISPLAY_NAME=""
if [ -z "$LOGIN" ]; then
  if [ "$(jq -r '(.Self.Tags // []) | length' <<<"$SELF")" != 0 ]; then
    die "this machine is tagged (an auth key with tags), so it has no owner: set TASKDESK_OWNER_LOGIN=<your Tailscale login> and run again"
  fi
  uid="$(jq -r '.Self.UserID // empty' <<<"$SELF")"
  LOGIN="$(jq -r --arg u "$uid" '.User[$u].LoginName // empty' <<<"$SELF")"
  DISPLAY_NAME="$(jq -r --arg u "$uid" '.User[$u].DisplayName // empty' <<<"$SELF")"
  if [ -z "$LOGIN" ]; then
    dry || die "could not read this machine's owner from Tailscale: set TASKDESK_OWNER_LOGIN=<your Tailscale login>"
    LOGIN="you@example.com"
  fi
fi
ID="${TASKDESK_OWNER_ID:-}"
if [ -z "$ID" ]; then
  ID="$(printf '%s' "${LOGIN%%@*}" | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9-]+/-/g; s/^[^a-z]+//; s/-+$//' | cut -c1-24)"
  ID="${ID%-}"
  [ -n "$ID" ] || ID=owner
fi
PEOPLE=/srv/taskdesk/data/people.json
if [ -f "$PEOPLE" ] && jq -e --arg l "$LOGIN" '[.people[]?.logins[]?] | index($l)' "$PEOPLE" >/dev/null 2>&1; then
  ok "$LOGIN is already a person here"
else
  args=("$ID" --login "$LOGIN" --admin)
  [ -n "$DISPLAY_NAME" ] && args+=(--name "$DISPLAY_NAME")
  dry && args+=(--dry-run)
  rc=0
  "$ROOT/scripts/add-person.sh" "${args[@]}" 2>&1 | sed 's/^/  /' || rc=${PIPESTATUS[0]}
  [ "$rc" = 0 ] || die "add-person.sh failed (see above)"
  ok "$LOGIN is the first person (id $ID, admin)"
  NEED_INSTALL=1
fi

step "5. Taskdesk for several people"
DROPIN=/etc/systemd/system/taskdesk.service.d/multiplayer.conf
if [ "${NEED_INSTALL:-0}" = 1 ] || [ ! -f "$DROPIN" ] || ! grep -q "/home/td-$ID" "$DROPIN" 2>/dev/null; then
  if dry; then
    printf '    would run: TASKDESK_MULTIPLAYER=1 TASKDESK_DEPLOY_TRUNK=1 %s/scripts/install-server.sh\n' "$ROOT"
  else
    rc=0
    TASKDESK_MULTIPLAYER=1 TASKDESK_DEPLOY_TRUNK=1 WITH_HARDEN=0 "$ROOT/scripts/install-server.sh" 2>&1 \
      | sed '/^Left for you/,$d' | sed 's/^/  /' || rc=${PIPESTATUS[0]}
    [ "$rc" = 0 ] || die "install-server.sh failed (see above)"
  fi
  NEED_RESTART=1
else
  ok "the service already serves $ID"
fi
if [ "$NEED_RESTART" = 1 ] && systemd_up; then
  run systemctl restart taskdesk
  ok "taskdesk restarted"
fi

if [ "${WITH_HARDEN:-1}" = 1 ]; then
  step "6. Hardening"
  hargs=()
  dry && hargs+=(--dry-run)
  rc=0
  "$HERE/harden.sh" "${hargs[@]+"${hargs[@]}"}" 2>&1 | sed 's/^/  /' || rc=${PIPESTATUS[0]}
  [ "$rc" = 0 ] || warn "harden.sh failed (see above); Taskdesk works anyway"
fi

URL="https://$NAME/"
SSH_NOTE="ssh root@${NAME%%.*} over Tailscale"
[ -f /etc/ssh/sshd_config.d/10-taskdesk.conf ] && SSH_NOTE="$SSH_NOTE (public SSH takes keys only, no root login)"
motd "Taskdesk: $URL (open it on a device in your tailnet)" \
  "  SSH:     $SSH_NOTE" \
  "  Update:  sudo $DEPLOY_DIR/scripts/update-server.sh" \
  "  Check:   sudo /srv/taskdesk/app/scripts/doctor-server.sh" \
  "  Logs:    journalctl -u taskdesk -f"
echo
echo "SSH: $SSH_NOTE"
echo "Open $URL on a device in your tailnet"
