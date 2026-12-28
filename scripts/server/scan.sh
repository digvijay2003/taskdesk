#!/usr/bin/env bash
# Server Security's scan (docs/server-security.md), run as root by deploy/taskdesk-security-scan.{service,timer}
# every hour. It only collects and judges; it changes nothing on the server. Also by hand:
#
#   sudo ./scripts/server/scan.sh            # scan now (also when Server Security is off: you asked)
#   sudo ./scripts/server/scan.sh --timer    # what the timer runs: nothing while Server Security is off
#   sudo ./scripts/server/scan.sh --shadow   # use separate state and cached apt indexes, never apply settings
#   sudo ./scripts/server/scan.sh --show     # a short summary of the last report
#
# What it looks at: Ubuntu's pending updates (security ones marked) and the running kernel; Trivy (pinned in trivy.sh, installed on
# first use to /usr/local/lib/taskdesk-security/trivy) on the host's packages and binaries and on the images of
# every running container (system Docker and each person's rootless Docker); which program listens on a port the
# internet reaches (with the package it belongs to); and the CISA list of known exploited vulnerabilities (KEV, once a
# day). scripts/server/scan.mjs turns that into /var/lib/taskdesk-security/scan.json. Each run also keeps the safety
# delay for updates (cooldown.mjs: an apt pin per update that must still wait) and the reboot window (auto-reboot.sh)
# in step with the settings.
#
# Network: Trivy's vulnerability database (mirror.gcr.io, once a day), the KEV list (cisa.gov, else CISA's own copy on
# GitHub, once a day), apt's
# mirrors. Nothing about this server is sent anywhere.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"

STATE_DIR="${TASKDESK_SECURITY_DIR:-/var/lib/taskdesk-security}"
DATA="${TASKDESK_DATA_DIR:-}"
TRIVY="${TASKDESK_TRIVY:-/usr/local/lib/taskdesk-security/trivy}"
CACHE="${TASKDESK_TRIVY_CACHE:-/var/cache/taskdesk-security/trivy}"
KEV_URL="https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json"
# CISA's own copy of the same list (github.com/cisagov/kev-data): cisa.gov refuses some hosting networks (403 from
# Hetzner, #5169), and without the list nothing is ever marked known exploited.
KEV_MIRROR="https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json"
NODE="$(command -v node || echo /usr/local/bin/node)"
REPORT="$STATE_DIR/scan.json"

MODE=now
for a in "$@"; do
  case "$a" in
    --timer) MODE=timer ;;
    --shadow) MODE=shadow ;;
    --show) MODE=show ;;
    --data=*) DATA="${a#--data=}" ;;
    *) die "unknown option $a (--timer, --shadow, --show, --data=DIR)" ;;
  esac
done

if [ "$MODE" = show ]; then
  [ -f "$REPORT" ] || die "no scan yet: sudo $0"
  exec "$NODE" -e '
    const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const c = r.counts;
    console.log(`${new Date(r.at).toISOString()}  act ${c.act} · watch ${c.watch} · info ${c.info} · known exploited ${c.kev} · reachable ${c.exposed}`);
    if (!r.ok) console.log("problems: " + r.errors.join("; "));
    for (const f of r.findings.filter((f) => f.level !== "info").slice(0, 40))
      console.log(`${f.level.padEnd(5)} ${f.severity.padEnd(8)} ${f.kind.padEnd(6)} ${f.pkg} ${f.installed}${f.fixed.length ? " → " + f.fixed[0] : ""}  [${f.image || f.target}]${f.kev.length ? "  KEV " + f.kev.join(",") : ""}${f.exposed ? "  REACHABLE" : ""}`);
  ' "$REPORT"
fi

need_root
if [ "$MODE" = shadow ]; then
  [ -z "$DATA" ] || die "--shadow does not read the app's settings"
  STATE_DIR="${TASKDESK_SECURITY_DIR:-/var/lib/taskdesk-security-shadow}"
  CACHE="${TASKDESK_TRIVY_CACHE:-/var/cache/taskdesk-security-shadow/trivy}"
  REPORT="$STATE_DIR/scan.json"
  [ -n "${TASKDESK_TRIVY:-}" ] || die "--shadow requires TASKDESK_TRIVY to point to a scanner already installed"
fi
R=""
err() { if [ -n "${R:-}" ]; then printf '%s\n' "$*" >>"$R/errors.txt"; else warn "$*"; fi; }

# Off unless Server Security is on (settings.json in the service's data folder, written by the app; checked and
# clamped by securitysettings.mjs, root never trusts it as is). The timer runs every hour either way; a person running
# it by hand gets a scan.
SEC_MODE=off SEC_REBOOT_WINDOW=03:00-05:00 SEC_PAUSED=0
if [ -n "$DATA" ] && [ ! -L "$DATA/security" ]; then
  eval "$("$NODE" "$HERE/securitysettings.mjs" shell "$DATA/security/settings.json")"
fi
UPDATES="$STATE_DIR/updates.json"

# The safety delay for updates and the reboot window (docs/server-security.md, "Updates"). Off: no pins, updates as
# harden.sh set them up (at once), reboots as they were.
apply_settings() {
  [ -n "$DATA" ] || return 0
  "$HERE/update-pins.sh" "$DATA" >/dev/null || err "the safety delay for updates could not be worked out"
  [ "$SEC_MODE" = off ] && return 0
  # Reboots for updates only in the window and only when no chat works (auto-reboot.sh); none while paused.
  [ -x /usr/local/sbin/taskdesk-reboot-if-needed ] || "$HERE/auto-reboot.sh" >/dev/null 2>&1 || err "automatic reboots could not be set up (scripts/server/auto-reboot.sh)"
  local conf=/etc/taskdesk/reboot.env auto=1
  [ "$SEC_PAUSED" = 1 ] && auto=0
  if [ -f "$conf" ]; then
    sed -i -e "s/^REBOOT_WINDOW=.*/REBOOT_WINDOW=\"$SEC_REBOOT_WINDOW\"/" -e "s/^REBOOT_AUTO=.*/REBOOT_AUTO=$auto/" "$conf"
  fi
}


install -d -m 0755 "$STATE_DIR"
install -d -m 0700 "$CACHE"
exec 8>"$STATE_DIR/scan.lock"
flock -n 8 || { info "a scan is already running"; exit 0; }

if [ "$MODE" = timer ] && [ "$SEC_MODE" = off ]; then
  apply_settings
  exit 0
fi

# The pinned Trivy, installed on first use (and again when the pin in trivy.sh changes).
if [ -z "${TASKDESK_TRIVY:-}" ]; then "$HERE/trivy.sh" >/dev/null || die "Trivy could not be installed (sudo $HERE/trivy.sh)"; fi
[ -x "$TRIVY" ] || die "Trivy is missing ($TRIVY)"

RAW="$STATE_DIR/scan-raw"
rm -rf "$RAW.new"
install -d -m 0700 "$RAW.new"
R="$RAW.new"
export TRIVY_CACHE_DIR="$CACHE" TRIVY_QUIET=true TRIVY_NO_PROGRESS=true TRIVY_DISABLE_TELEMETRY=true

# --- Ubuntu: updates, kernel, reboot ----------------------------------------------------------------------------
if [ "$MODE" = shadow ]; then
  "$NODE" "$HERE/cooldown.mjs" apply --days 3 --state "$STATE_DIR/first-seen.json" --pins "$STATE_DIR/shadow-pins" --out "$UPDATES" >/dev/null \
    || err "the shadow update plan could not be worked out"
else
  "$HERE/apt-update.sh" >/dev/null 2>&1 || err "apt-get update failed: pending updates may be out of date"
  apply_settings
fi
apt list --upgradable 2>/dev/null | tail -n +2 >"$R/apt-upgradable.txt"
{
  echo "running=$(uname -r)"
  echo "newest=$(find /boot -maxdepth 1 -name 'vmlinuz-*' -printf '%f\n' 2>/dev/null | sed 's/^vmlinuz-//' | sort -V | tail -1)"
  [ -f /var/run/reboot-required ] && echo "reboot_required=1" || echo "reboot_required=0"
  if [ -r /var/run/reboot-required.pkgs ]; then
    printf 'reboot_pkgs=%s\n' "$(tr '\n' ' ' </var/run/reboot-required.pkgs)"
  else
    echo "reboot_pkgs="
  fi
  echo "booted_at=$(uptime -s 2>/dev/null)"
} >"$R/host.txt"

# --- What listens, and who it is ---------------------------------------------------------------------------------
ufw status >"$R/ufw.txt" 2>&1 || true
: >"$R/listeners.tsv"
ss -H -tulnp 2>/dev/null | while read -r proto _ _ _ local _ rest; do
  case "$proto" in tcp | udp) ;; *) continue ;; esac
  port="${local##*:}"
  addr="${local%:*}"
  addr="${addr%%%*}"; addr="${addr#[}"; addr="${addr%]}"
  [[ $port =~ ^[0-9]+$ ]] || continue
  what="$(sed -n 's/.*users:(("\([^"]*\)".*/\1/p' <<<"$rest")"
  pid="$(sed -n 's/.*pid=\([0-9]*\).*/\1/p' <<<"$rest")"
  exe="-"; pkg="-"
  if [ -n "$pid" ]; then
    exe="$(readlink "/proc/$pid/exe" 2>/dev/null | sed 's/ (deleted)$//')"
    # A socket systemd holds for a program it starts on demand (sshd on Ubuntu 24.04) names systemd: the program is it.
    if [ "${exe##*/}" = systemd ] && [ -n "$what" ] && [ "$what" != systemd ]; then
      exe="$(PATH=/usr/sbin:/usr/bin:/sbin:/bin command -v "$what" 2>/dev/null)"
    fi
    [ -n "$exe" ] || exe="-"
    [ "$exe" != - ] && pkg="$(dpkg -S "$exe" 2>/dev/null | head -1 | cut -d: -f1)"
    [ -n "$pkg" ] || pkg="-"
  fi
  printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$proto" "$port" "${addr:-*}" "${what:--}" "$exe" "$pkg"
done >"$R/listeners.tsv"

# --- Trivy ---------------------------------------------------------------------------------------------------------
"$TRIVY" --version 2>/dev/null | sed -n 's/^Version: //p' | head -1 >"$R/trivy-version.txt"
if "$TRIVY" image --download-db-only >/dev/null 2>"$R/trivy-db.log"; then
  date +%s000 >"$R/db-at.txt"
else
  err "the vulnerability database could not be updated (trivy-db.log): findings may be out of date"
fi
"$TRIVY" rootfs / --scanners vuln --severity HIGH,CRITICAL --skip-db-update --timeout 30m \
  --skip-dirs /proc,/sys,/dev,/run,/home,/srv,/root,/var/lib/taskdesk-accounts,/tmp,/mnt,/media,/snap,/var/lib/docker,/var/lib/containerd,/var/cache,/var/backups,/var/lib/taskdesk-security \
  -f json -o "$R/trivy-host.json" >/dev/null 2>>"$R/trivy.log" || err "the host scan failed (trivy.log)"

# Running containers: system Docker and every person's rootless Docker; one scan per image.
: >"$R/containers.tsv"
socks=()
[ -S /var/run/docker.sock ] && socks+=(unix:///var/run/docker.sock)
for s in /run/user/*/docker.sock; do [ -S "$s" ] && socks+=("unix://$s"); done
declare -A seen=()
n=0
for s in "${socks[@]}"; do
  owner=root
  case "$s" in */run/user/*) uid="${s#unix:///run/user/}"; owner="$(getent passwd "${uid%%/*}" | cut -d: -f1)" ;; esac
  while IFS=$'\t' read -r name image ports; do
    [ -n "$image" ] || continue
    id="$(DOCKER_HOST="$s" docker image inspect -f '{{.Id}}' "$image" 2>/dev/null)"
    printf '%s\t%s\t%s\t%s\t%s\n' "$owner" "$name" "$image" "${id:--}" "${ports:--}" >>"$R/containers.tsv"
    [ -n "$id" ] && [ -z "${seen[$id]:-}" ] || continue
    seen[$id]=1
    n=$((n + 1))
    "$TRIVY" image --docker-host "$s" --image-src docker --scanners vuln --severity HIGH,CRITICAL --skip-db-update \
      --timeout 15m -f json -o "$R/trivy-image-$n.json" "$image" >/dev/null 2>>"$R/trivy.log" \
      || err "the scan of image $image failed (trivy.log)"
  done < <(DOCKER_HOST="$s" docker ps --format '{{.Names}}\t{{.Image}}\t{{.Ports}}' 2>/dev/null)
done

# --- Known exploited vulnerabilities (CISA KEV), once a day --------------------------------------------------------
KEV="$STATE_DIR/kev.json"
if [ ! -s "$KEV" ] || [ -n "$(find "$KEV" -mmin +1200 2>/dev/null)" ]; then
  kev_ok=""
  for url in "$KEV_URL" "$KEV_MIRROR"; do
    if curl -fsSL --max-time 60 -o "$KEV.new" "$url" 2>/dev/null && "$NODE" -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).vulnerabilities.length > 0 || process.exit(1)' "$KEV.new" 2>/dev/null; then
      kev_ok=1; break
    fi
  done
  if [ -n "$kev_ok" ]; then
    chmod 0644 "$KEV.new" && mv "$KEV.new" "$KEV"
  else
    rm -f "$KEV.new"
    [ -s "$KEV" ] && err "the KEV list could not be updated; using the one from $(date -r "$KEV" +%F)" || true
  fi
fi

# --- The report ----------------------------------------------------------------------------------------------------
rm -rf "$RAW"
mv "$R" "$RAW"
ign_json=()
[ -f "$STATE_DIR/ignores.json" ] && ign_json=(--ignores-json "$STATE_DIR/ignores.json")
"$NODE" "$HERE/scan.mjs" report --raw "$RAW" --kev "$KEV" --ignore /etc/taskdesk/security-ignore "${ign_json[@]}" --out "$REPORT" \
  || die "the report could not be written"
