#!/usr/bin/env bash
# Puts a server that runs without its Dreamshift network (docs/mesh.md) on it by itself: update-server.sh calls this
# after every run that ended well (as root), so a server set up before the network (it used Tailscale, gone since
# TAS-298) switches over on its next update. Never fails the update: it logs and goes on.
#
#   sudo ./scripts/server/mesh-auto.sh          # what the update runs: only when due (below)
#   sudo ./scripts/server/mesh-auto.sh --now    # Update now in the app: try at once
#
# It runs scripts/server/mesh.sh (non-interactive; it opens 443/tcp, 3478/udp, 41642/udp and the sign-in port in ufw
# when ufw is active) only when all of these hold:
# - the network is not there yet: no TASKDESK_MESH_CONTROL in /etc/taskdesk/env (what mesh.sh writes last, and what
#   the service reads for caps.mesh);
# - TASKDESK_MESH_AUTO=off is not set (in the environment or /etc/taskdesk/env);
# - not a machine image or a test: TASKDESK_IMAGE_BUILD=1, systemd not running, or the 1-Click image's first login is
#   still to come (its own mesh-first.sh sets the network up then);
# - due: never tried, Update now, a new version at least an hour after the last try, or a day since the last try
#   (Let's Encrypt allows 5 failed tries per name in an hour).
# Checked before: nothing else listens on 443/tcp (a web server there is never taken over), a public IPv4 address (or a
# TASKDESK_MESH_HOST kept in /etc/taskdesk/mesh.conf). Dreamshift's own `tailscale serve --https=443` from before the
# network (it passes 443 to the service's socket; its address stopped working with TAS-298) is turned off first, and
# only when every 443 handler of that serve is Dreamshift's; anything else there stays and counts as taken.
# On a server that has the network already, it keeps Headscale's access rule current instead: the policy of
# deploy/headscale-policy.hujson goes to /etc/headscale/policy.hujson when it differs, and Headscale reads it again
# (SIGHUP, no restart: connected devices stay connected). Quiet while the rule is current.
# The result goes to /var/lib/taskdesk-update/mesh.json, root's, readable by the service (server/meshswitch.ts shows it
# to the admins): {ok, at, commit, reason, detail}; reason: port443 | noip | firewall | failed. No secrets in it.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"

NOW=0
case "${1:-}" in
  "") ;;
  --now) NOW=1 ;;
  -h | --help) sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) echo "unknown option $1 (--now)" >&2; exit 2 ;;
esac

# Paths can be moved for the tests (scripts/mesh-auto.test.mjs).
ENV_FILE="${TASKDESK_ENV_FILE:-/etc/taskdesk/env}"
MESH_CONF="${TASKDESK_MESH_CONF:-/etc/taskdesk/mesh.conf}"
STATE_DIR="${TASKDESK_UPDATE_STATE:-/var/lib/taskdesk-update}"
OUT="$STATE_DIR/mesh.json"
DEPLOYED_FILE="${TASKDESK_DEPLOYED_FILE:-/etc/taskdesk/deployed-commit}"
MESH_SH="${TASKDESK_MESH_SCRIPT:-$HERE/mesh.sh}"
HS_ETC="${TASKDESK_HS_ETC:-/etc/headscale}"
HS_OWNER="${TASKDESK_HS_OWNER:-root:headscale}"
POLICY_SRC="${TASKDESK_HS_POLICY:-$HERE/../../deploy/headscale-policy.hujson}"
SYSTEMD_DIR="${TASKDESK_SYSTEMD_DIR:-/run/systemd/system}"
FIRST_LOGIN="${TASKDESK_FIRST_LOGIN:-/etc/profile.d/taskdesk-first-login.sh}"
PEOPLE="${TASKDESK_DATA:-/srv/taskdesk/data}/people.json"
NOW_S="${TASKDESK_NOW:-$(date +%s)}"

env_val() { sed -n "s/^$1=//p" "$2" 2>/dev/null | tail -1; }
COMMIT="$(cat "$DEPLOYED_FILE" 2>/dev/null || true)"

# Why not now (prints the word), or nothing: due.
why_not() {
  [ -n "$(env_val TASKDESK_MESH_CONTROL "$ENV_FILE")" ] && { echo there; return; }
  [ "${TASKDESK_MESH_AUTO:-$(env_val TASKDESK_MESH_AUTO "$ENV_FILE")}" = off ] && { echo off; return; }
  [ "${TASKDESK_IMAGE_BUILD:-0}" = 1 ] && { echo image; return; }
  [ -d "$SYSTEMD_DIR" ] || { echo no-systemd; return; }
  [ -f "$FIRST_LOGIN" ] && [ ! -f "$PEOPLE" ] && { echo first-login; return; }
  [ "$NOW" = 1 ] && return 0
  [ -s "$OUT" ] || return 0
  local at commit
  at="$(jq -r '.at // 0' "$OUT" 2>/dev/null || echo 0)"
  commit="$(jq -r '.commit // ""' "$OUT" 2>/dev/null || true)"
  case "$at" in '' | *[!0-9]*) at=0 ;; esac
  [ $((NOW_S - at)) -ge 86400 ] && return 0
  [ "$commit" != "$COMMIT" ] && [ $((NOW_S - at)) -ge 3600 ] && return 0
  echo wait
}

result() {  # result <ok true|false> [reason] [detail]
  [ -d "$STATE_DIR" ] || return 0
  local tmp
  tmp="$(mktemp "$STATE_DIR/mesh.XXXXXX")"
  jq -n --argjson ok "$1" --argjson at "$NOW_S" --arg commit "$COMMIT" --arg reason "${2:-}" --arg detail "${3:-}" \
    '{ok: $ok, at: $at, commit: $commit} + (if $ok then {} else {reason: $reason, detail: $detail} end)' >"$tmp"
  chmod 0644 "$tmp"
  mv -f "$tmp" "$OUT"
}

# The network is there: Headscale's access rule as the repository has it (mesh.sh writes the same file). Only a rule
# mesh.sh wrote once is kept current (no policy file: Headscale is not this script's to change).
keep_policy() {
  [ -f "$HS_ETC/policy.hujson" ] && [ -f "$POLICY_SRC" ] || return 0
  install_copy "$POLICY_SRC" "$HS_ETC/policy.hujson" 0640 "$HS_OWNER"
  changed || return 0
  if systemctl kill -s HUP --kill-whom=main taskdesk-headscale.service >/dev/null 2>&1; then
    ok "Dreamshift network: access rule updated (devices now start from their saved network map)"
  else
    warn "Dreamshift network: access rule updated, but Headscale did not take it yet: sudo systemctl restart taskdesk-headscale"
  fi
}

WHY="$(why_not)"
case "$WHY" in
  "") ;;
  there) keep_policy; exit 0 ;;
  # The admin turned it off: no notice either.
  off) rm -f "$OUT"; exit 0 ;;
  *) exit 0 ;;
esac

echo "$(date '+%F %T') This server has no Dreamshift network yet: setting it up (scripts/server/mesh.sh, docs/mesh.md)."
# Dreamshift's old `tailscale serve` on 443 (tailnet.sh before TAS-298): every 443 handler passes to the service's socket.
own_serve_443() {
  have tailscale || return 1
  local sock
  sock="$(env_val TASKDESK_SOCKET "$ENV_FILE")"
  tailscale serve status --json 2>/dev/null | jq -e --arg p "unix:${sock:-/run/taskdesk/http.sock}" \
    '[(.Web // {}) | to_entries[] | select(.key | endswith(":443")) | (.value.Handlers // {})[] | .Proxy] | length > 0 and all(. == $p)' >/dev/null 2>&1
}
holder_443() { ss -Hltnp 'sport = :443' 2>/dev/null | head -1 || true; }

# 443/tcp: Headscale's. Another program there (a web server, a proxy) is never taken over.
if have ss; then
  holder="$(holder_443)"
  if printf '%s' "$holder" | grep -q '"tailscaled"' && own_serve_443 && tailscale serve --https=443 off >/dev/null 2>&1; then
    ok "turned off Dreamshift's old tailscale serve on 443/tcp (its address stopped working with TAS-298)"
    for _ in 1 2 3 4 5; do
      holder="$(holder_443)"
      [ -z "$holder" ] && break
      sleep 1
    done
  fi
  if [ -n "$holder" ] && ! printf '%s' "$holder" | grep -q headscale; then
    who="$(printf '%s' "$holder" | sed -n 's/.*users:(("\([^"]*\)".*/\1/p')"
    warn "port 443/tcp is used by ${who:-another program}: the Dreamshift network needs it (not set up)"
    result false port443 "Port 443/tcp is used by ${who:-another program}."
    exit 0
  fi
fi
if [ -z "$(env_val TASKDESK_MESH_HOST "$MESH_CONF")" ] && [ -z "${TASKDESK_MESH_HOST:-}" ]; then
  IFS='|' read -r ip _ <<<"$(mesh_addresses || true)"
  if [ -z "$ip" ]; then
    warn "no public IPv4 address found: behind NAT, run it by hand with TASKDESK_MESH_HOST=<a name that points here>"
    result false noip "No public IPv4 address found."
    exit 0
  fi
fi

LOG="$(mktemp)"
rc=0
timeout 1800 "$MESH_SH" >"$LOG" 2>&1 || rc=$?
sed 's/^/  /' "$LOG"
if [ "$rc" = 0 ]; then
  result true
  ok "the Dreamshift network is up: people pair their phones and computers again (Settings › Environments › Add)"
else
  line="$(grep '✗' "$LOG" | tail -1 | sed 's/.*✗[^ ]* //' | cut -c1-300 || true)"
  reason=failed
  case "$line" in
    *"blocked from outside"* | *firewall*) reason=firewall ;;
    *"no public IPv4"*) reason=noip ;;
  esac
  warn "mesh.sh failed (exit $rc): ${line:-see above}"
  result false "$reason" "${line:-mesh.sh stopped with exit $rc.}"
fi
rm -f "$LOG"
exit 0
