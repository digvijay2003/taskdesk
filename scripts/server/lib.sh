# Shared helpers for the optional server scripts in scripts/server/ (harden.sh, limits.sh, auto-reboot.sh, backup.sh,
# browser-exit.sh) and scripts/add-person.sh. Source it, do not run it.
#
# Every script that sources this takes --dry-run (or DRY_RUN=1): it then prints what it would write or run and changes
# nothing. write_file only writes when the content differs, so every script is safe to run again.
# shellcheck shell=bash
# TASKDESK_* also as DREAMSHIFT_* (the product is being renamed; scripts/envalias.sh says which value wins).
if [ -f "$(dirname "${BASH_SOURCE[0]}")/../envalias.sh" ]; then . "$(dirname "${BASH_SOURCE[0]}")/../envalias.sh"; dreamshift_env_mirror; fi

export DEBIAN_FRONTEND=noninteractive
export NEEDRESTART_SUSPEND=1
DRY_RUN="${DRY_RUN:-0}"
CHANGED=0
# The last part of a pipe runs in this shell, not in a subshell, so `producer | write_file FILE` sets CHANGED for its
# caller (without it the caller kept the CHANGED of the write before). Scripts run without job control, where bash
# honours it. A `... | while read` loop at the end of a pipe therefore also sets its variables here.
shopt -s lastpipe

ok() { printf '  \033[32m✓\033[0m %s\n' "$*"; }
info() { printf '  · %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
die() { DIE_MSG="$*"; printf '  \033[31m✗\033[0m %s\n' "$*" >&2; exit 1; }
step() { printf '\n%s\n' "$*"; }
have() { command -v "$1" >/dev/null 2>&1; }
dry() { [ "$DRY_RUN" = 1 ]; }
systemd_up() { [ "${SKIP_SYSTEMD:-0}" != 1 ] && [ -d /run/systemd/system ]; }

# Takes --dry-run out of "$@" (call: parse_dry "$@"; set -- "${ARGS[@]}").
ARGS=()
parse_dry() {
  ARGS=()
  local a
  for a in "$@"; do
    if [ "$a" = --dry-run ] || [ "$a" = -n ]; then DRY_RUN=1; else ARGS+=("$a"); fi
  done
  if dry; then info "dry run: nothing is changed"; fi
}

need_root() {
  [ "$(id -u)" = 0 ] && return 0
  dry && { warn "not root: a dry run only shows what root would do"; return 0; }
  die "Run it as root: sudo $0"
}

# keep_setting FILE NAME DEFAULT: prints the value of the variable NAME. A value given in the environment is saved to
# FILE (NAME=value lines, never sourced), so a later run without it (finishing the setup over SSH) uses the same one;
# without it the value comes from FILE, else DEFAULT. A dry run reads but writes nothing.
keep_setting() {
  local file="$1" name="$2" def="$3" val="${!2:-}"
  if [ -n "$val" ]; then
    if ! dry && [ "$(sed -n "s/^$name=//p" "$file" 2>/dev/null | tail -1)" != "$val" ]; then
      mkdir -p "$(dirname "$file")"
      { grep -v "^$name=" "$file" 2>/dev/null || true; printf '%s=%s\n' "$name" "$val"; } | write_whole "$file" 0644
    fi
  elif [ -r "$file" ]; then
    val="$(sed -n "s/^$name=//p" "$file" | tail -1)"
  fi
  printf '%s\n' "${val:-$def}"
}

# backup_time FILE: the time of the daily backup as HH:MM, from BACKUP_TIME in FILE (backup.env, read here, never run):
# quoted or not and with or without the leading zero, as taskdesk-backup's shell reads it. Without it: 03:15. A value
# that is no time of day (24:00, 7.30) keeps 03:15 and says so on stderr: systemd refuses it, the timer has no next run.
backup_time() {
  local t=""
  [ -r "$1" ] && t="$(sed -n 's/^BACKUP_TIME=//p' "$1" | tail -1 | tr -d "'\"")"
  if [[ $t =~ ^([01]?[0-9]|2[0-3]):([0-5][0-9])$ ]]; then
    printf '%02d:%s\n' "$((10#${BASH_REMATCH[1]}))" "${BASH_REMATCH[2]}"
    return
  fi
  [ -z "$t" ] || warn "BACKUP_TIME=$t in $1 is not a time of day (00:00 to 23:59): the backup runs at 03:15" >&2
  echo 03:15
}

# is_public_v4 IP: 0 when IP is a valid IPv4 address outside private, loopback, link-local, CGNAT and multicast ranges.
is_public_v4() {
  local ip="${1:-}" a b c d
  ip="$(printf '%s' "$ip" | tr -d '\r\n')"
  [[ $ip =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || return 1
  a="${BASH_REMATCH[1]}" b="${BASH_REMATCH[2]}" c="${BASH_REMATCH[3]}" d="${BASH_REMATCH[4]}"
  if [ "$a" -gt 255 ] || [ "$b" -gt 255 ] || [ "$c" -gt 255 ] || [ "$d" -gt 255 ]; then return 1; fi
  if [ "$ip" != "$((10#$a)).$((10#$b)).$((10#$c)).$((10#$d))" ]; then return 1; fi
  a=$((10#$a))
  b=$((10#$b))
  if [ "$a" -eq 0 ] || [ "$a" -eq 10 ] || [ "$a" -eq 127 ] || [ "$a" -ge 224 ]; then return 1; fi
  if [ "$a" -eq 169 ] && [ "$b" -eq 254 ]; then return 1; fi
  if [ "$a" -eq 192 ] && [ "$b" -eq 168 ]; then return 1; fi
  if [ "$a" -eq 172 ] && [ "$b" -ge 16 ] && [ "$b" -le 31 ]; then return 1; fi
  if [ "$a" -eq 100 ] && [ "$b" -ge 64 ] && [ "$b" -le 127 ]; then return 1; fi
  return 0
}

# route_src_v4: prints the IPv4 source address the kernel uses toward 1.1.1.1.
route_src_v4() {
  ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -1
}

# _imds_public_v4 HEADER URL: fetches a plain-text IP from cloud metadata. Returns 0 + IP on valid public IPv4, 1 on
# HTTP error or non-public payload (try next vendor), or 2 on TCP/timeout error (metadata endpoint unreachable).
_imds_public_v4() {
  local header="$1" url="$2" ip="" rc=0
  ip="$(curl -fsS --connect-timeout 1 --max-time 2 -H "$header" "$url" 2>/dev/null)" || rc=$?
  if [ "$rc" -eq 0 ]; then
    if is_public_v4 "$ip"; then
      printf '%s\n' "$(printf '%s' "$ip" | tr -d '\r\n')"
      return 0
    fi
    return 1
  fi
  [ "$rc" -eq 22 ] && return 1
  return 2
}

# metadata_public_v4 [BASE_URL [ECHO_URL]]: asks cloud instance metadata (AWS IMDSv2, Google Cloud, Azure) for a
# 1:1 NAT public IPv4 using short timeouts. Stops immediately on TCP/timeout failures so non-cloud hosts do not wait
# across probes. On Oracle Cloud (OCI IMDSv2 /opc/v2/instance/), where metadata confirms a 1:1 NAT cloud VM but omits
# the public IPv4, falls back to a short IPv4 echo lookup validated with is_public_v4.
metadata_public_v4() {
  local base="${1:-http://169.254.169.254}" echo_url="${2:-https://checkip.amazonaws.com}" token="" oci="" ip="" rc=0
  have curl || return 1

  # AWS EC2 (IMDSv2): request a short-lived session token first, then read public-ipv4.
  token="$(curl -fsS --connect-timeout 1 --max-time 2 -X PUT \
    -H "X-aws-ec2-metadata-token-ttl-seconds: 60" \
    "$base/latest/api/token" 2>/dev/null)" || rc=$?
  if [ "$rc" -eq 0 ] && [ -n "$token" ]; then
    rc=0
    _imds_public_v4 "X-aws-ec2-metadata-token: $token" "$base/latest/meta-data/public-ipv4" || rc=$?
    [ "$rc" -eq 0 ] && return 0
    [ "$rc" -eq 2 ] && return 1
  elif [ "$rc" -ne 0 ] && [ "$rc" -ne 22 ]; then
    return 1
  fi

  # Google Cloud Compute Engine
  rc=0
  _imds_public_v4 "Metadata-Flavor: Google" \
    "$base/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip" || rc=$?
  [ "$rc" -eq 0 ] && return 0
  [ "$rc" -eq 2 ] && return 1

  # Microsoft Azure
  rc=0
  _imds_public_v4 "Metadata: true" \
    "$base/metadata/instance/network/interface/0/ipv4/ipAddress/0/publicIpAddress?api-version=2021-02-01&format=text" || rc=$?
  [ "$rc" -eq 0 ] && return 0
  [ "$rc" -eq 2 ] && return 1

  # Oracle Cloud Infrastructure (IMDSv2): /opc/v2/instance/ confirms a cloud VM behind 1:1 NAT,
  # but OCI metadata omits the public IPv4. Only then fall back to an IPv4 echo lookup.
  rc=0
  oci="$(curl -fsS --connect-timeout 1 --max-time 2 \
    -H "Authorization: Bearer Oracle" \
    "$base/opc/v2/instance/" 2>/dev/null)" || rc=$?
  if [ "$rc" -eq 0 ] && [[ $oci == *'"availabilityDomain"'* || $oci == *'"compartmentId"'* ]]; then
    ip="$(curl -4fsS --connect-timeout 2 --max-time 3 "$echo_url" 2>/dev/null || true)"
    if is_public_v4 "$ip"; then
      printf '%s\n' "$(printf '%s' "$ip" | tr -d '\r\n')"
      return 0
    fi
  fi
  return 1
}

# mesh_addresses [IMDS_BASE [ECHO_URL]]: prints "<public_ip>|<bind_ip>". A public route source uses that address for
# both; a private route source whose cloud metadata yields a public IPv4 (1:1 NAT) binds 0.0.0.0 because the public IP
# is not on a local interface; otherwise prints "|0.0.0.0" and returns 1.
mesh_addresses() {
  local base="${1:-http://169.254.169.254}" echo_url="${2:-}" src="" ip=""
  src="$(route_src_v4 || true)"
  if is_public_v4 "$src"; then
    printf '%s|%s\n' "$src" "$src"
    return 0
  fi
  if [ -n "$src" ] || [ "$base" != "http://169.254.169.254" ]; then
    if ip="$(metadata_public_v4 "$base" ${echo_url:+"$echo_url"})"; then
      printf '%s|%s\n' "$ip" "0.0.0.0"
      return 0
    fi
  fi
  printf '|%s\n' "0.0.0.0"
  return 1
}

# le_lines < JOURNAL: Headscale's ACME lines, without the noise of TLS handshakes that carry no answer of Let's
# Encrypt ("http: TLS handshake error from …: acme/autocert: missing certificate", EOF): mesh.sh's own check of the
# certificate makes one every few seconds, so they filled the newest lines and hid Let's Encrypt's own error (#1198).
le_lines() {
  local line lc keep='acme|certificate|tls' real='urn:ietf|acme:error|acme: error|too many|unable to|authoriz|timeout|connection'
  while IFS= read -r line || [ -n "$line" ]; do
    lc="${line,,}"
    [[ $lc =~ $keep ]] || continue
    if [[ $lc == *"tls handshake error"* ]] && ! [[ $lc =~ $real ]]; then continue; fi
    printf '%s\n' "$line"
  done
}

# Why Let's Encrypt gave mesh.sh no certificate, from Headscale's newest ACME log lines (whole lines: the words that
# matter can sit past any cut, #1198). le_kind LOG prints one of: ratelimit (5 certificates per exact name in 7 days,
# reached by reinstalls on one IP, as the default <ip>.sslip.io name stays the same; another name helps), failedauth
# (5 failed tries per name in an hour, after a closed port), limit (another rate limit), connection (Let's Encrypt
# could not reach 443/tcp: a firewall in front of the server; its words: acme:error:connection or :tls, "Timeout
# during connect (likely firewall problem)", "Connection refused", "Error getting validation data"), passing (an error
# Let's Encrypt gives a new account or order in its first minutes and Headscale gets past by itself:
# accountDoesNotExist, "No such authorization", badNonce, a 5xx; #1327), other, none (no ACME error in the log).
le_kind() {
  local log conn='acme:error:(connection|tls)|timeout (during|after) connect|connection (refused|reset)|no route to host|firewall|error getting validation data|i/o timeout'
  local pass='acme:error:(accountdoesnotexist|badnonce|serverinternal|ordernotready)|no such authorization|no such order|service unavailable|acme: error: 50[0-9] '
  log="$(printf '%s\n' "$1" | le_lines)"
  log="${log,,}"
  if [[ $log == *"too many certificates"* ]]; then echo ratelimit
  elif [[ $log == *"too many failed authorizations"* ]]; then echo failedauth
  elif [[ $log == *"error:ratelimited"* ]]; then echo limit
  elif [[ $log =~ $conn ]]; then echo connection
  elif [[ $log =~ $pass ]]; then echo passing
  elif [[ $log =~ acme:error:|acme:\ |autocert ]]; then echo other
  else echo none
  fi
}

# le_other_name HOST IP: another public DNS name for IP with its own Let's Encrypt limit: <ip>.nip.io, or the dotted
# <ip>.sslip.io when HOST already is that.
le_other_name() {
  local host="$1" ip="${2:-<public IPv4>}" other
  other="$ip.nip.io"
  [ "$host" != "$other" ] || other="$ip.sslip.io"
  printf '%s\n' "$other"
}

# le_retry_after LOG: the time Let's Encrypt names in "retry after 2026-12-12 09:12:03 UTC", as "2026-12-12 09:12 UTC".
le_retry_after() {
  printf '%s\n' "$1" | sed -n 's/.*[Rr]etry after \([0-9]\{4\}-[0-9][0-9]-[0-9][0-9]\)[ T]\([0-9][0-9]:[0-9][0-9]\)[0-9:.]* *\(UTC\|Z\).*/\1 \2 UTC/p' | tail -1
}

# fw_fix: how to open the ports in the firewall in front of this server, for its provider: the same words the setup
# page shows (electron/setupclaim.cjs PROVIDERS, through setup-report.mjs fix; TASKDESK_PROVIDER picks one).
fw_fix() {
  local fix="" def="Open 443/tcp, 8444/tcp, 3478/udp and 41642/udp in the firewall in front of the server (the cloud provider's firewall, security group or cloud firewall), from anywhere."
  if [ -f "$SETUP_REPORT" ] && have node; then fix="$(timeout 10 node "$SETUP_REPORT" fix 2>/dev/null || true)"; fi
  printf '%s\n' "${fix:-$def}"
}

# le_problem HOST IP LOG: the message for the person. A limit of Let's Encrypt is named as one; a connection error
# points to a blocked port. A failed-authorization limit reports the pause; when the log names no clear reason the
# blocked port is still the first thing to check (a firewall in front of the server leaves no connection error in
# Headscale's log, #1198). Every 443/tcp message ends in how to open it at this server's provider (fw_fix).
le_problem() {
  local host="$1" ip="$2" log="$3" other when type fix
  other="$(le_other_name "$host" "$ip")"
  when="$(le_retry_after "$log")"
  local blocked="443/tcp is blocked from outside this server: a firewall in front of it (the provider's cloud firewall or security group, which ufw on the server cannot see) lets nothing in."
  case "$(le_kind "$log")" in
    ratelimit)
      printf '%s\n' "Let's Encrypt has issued too many certificates for $host this week (5 per name in 7 days; every install on this IP uses the same name). Install again with another name, e.g. TASKDESK_MESH_HOST=$other, or wait until ${when:-the 7 days are over}." ;;
    limit)
      printf '%s\n' "A rate limit of Let's Encrypt stops the certificate for $host. Install again with another name, e.g. TASKDESK_MESH_HOST=$other, or wait${when:+ until $when}." ;;
    failedauth)
      fix="$(fw_fix)"
      printf '%s\n' "Let's Encrypt paused certificate requests for $host after 5 failed authorization attempts in an hour. Headscale tries again by itself${when:+ after $when}. If the provider firewall still blocks 443/tcp, check its rules: $fix" ;;
    connection)
      fix="$(fw_fix)"
      printf '%s\n' "$blocked Let's Encrypt could not reach it for a certificate for $host. $fix Headscale tries again by itself." ;;
    passing)
      fix="$(fw_fix)"
      type="$(printf '%s\n' "$log" | grep -oiE 'acme:error:[a-z]+|no such authorization|no such order' | tail -1 | sed 's/.*://' || true)"
      printf '%s\n' "Let's Encrypt has given no certificate for $host yet; it still answers Headscale's tries with a passing error${type:+ ($type)}. When that lasts, 443/tcp is most likely blocked from outside this server by a firewall in front of it (the provider's cloud firewall or security group, which ufw cannot see). $fix Headscale tries again by itself." ;;
    other)
      type="$(printf '%s\n' "$log" | grep -oiE 'acme:error:[a-z]+' | tail -1 | sed 's/.*://' || true)"
      if [ -n "$type" ]; then
        printf '%s\n' "Let's Encrypt refused a certificate for $host ($type); Headscale's line is below. Headscale tries again by itself."
      else
        fix="$(fw_fix)"
        printf '%s\n' "Let's Encrypt has given no certificate for $host; Headscale's line is below. Most often 443/tcp is blocked from outside this server by a firewall in front of it (the provider's cloud firewall or security group, which ufw cannot see). $fix Headscale tries again by itself."
      fi ;;
    *)
      fix="$(fw_fix)"
      printf '%s\n' "Let's Encrypt has given no certificate for $host, and Headscale's log names no reason. Most often 443/tcp is blocked from outside this server by a firewall in front of it (the provider's cloud firewall or security group, which ufw cannot see). $fix Headscale tries again by itself." ;;
  esac
}

# le_final KIND: 0 when waiting longer does not help (a limit of Let's Encrypt, a closed port, an error such as caa).
# A passing error and none (no ACME line yet) are worth waiting for.
le_final() { case "$1" in passing|none) return 1 ;; *) return 0 ;; esac; }

# le_wait HOST [FIRST] [MAX] [SINCE]: waits for the certificate (the caller's cert_ok) and returns 0 once it is there.
# After FIRST seconds (90) it reads Headscale's newest ACME lines (the caller's acme_log SINCE) and gives up (1) at
# once on a final answer (le_final); while Let's Encrypt only gives passing errors it keeps waiting, every try a bit
# longer apart (5 s up to 20 s), up to MAX seconds in all (TASKDESK_CERT_WAIT, 600), with a line every 30 s here and on
# the setup page, so the setup shows "waiting" and not "stopped" (#1327: the certificate came 10 s after the install
# had given up).
le_wait() {
  local host="$1" first="${2:-90}" max="${3:-${TASKDESK_CERT_WAIT:-600}}" since="${4:-}" waited=0 pause=5 said=0 kind why
  while :; do
    cert_ok && return 0
    if [ "$waited" -ge "$first" ]; then
      kind="$(le_kind "$(acme_log "$since")")"
      le_final "$kind" && return 1
      [ "$waited" -lt "$max" ] || return 1
      if [ $((waited - said)) -ge 30 ] || [ "$said" = 0 ]; then
        said="$waited"
        why="no answer yet"
        [ "$kind" != passing ] || why="a passing error of Let's Encrypt, Headscale tries again by itself"
        info "still waiting for the Let's Encrypt certificate for $host (${waited}s of up to ${max}s; $why)"
        setup_report info "current=Waiting for the Let's Encrypt certificate for $host ($why)"
      fi
      [ "$pause" -ge 20 ] || pause=$((pause + 5))
    fi
    sleep "$pause"
    waited=$((waited + pause))
  done
}

# le_fallback HOST DEFAULT CHOSEN IP LOG: the name mesh.sh switches to by itself when Let's Encrypt's limit per name is
# used up for the default name (<ip with dashes>.sslip.io): <ip>.nip.io. Nothing when the person chose the name
# (CHOSEN=1: TASKDESK_MESH_HOST given or kept in mesh.conf), for any other problem, or without a public IPv4.
le_fallback() {
  local host="$1" def="$2" chosen="$3" ip="$4" log="$5"
  [ "$chosen" = 0 ] && [ -n "$ip" ] && [ -n "$def" ] && [ "$host" = "$def" ] || return 0
  [ "$(le_kind "$log")" = ratelimit ] || return 0
  le_other_name "$host" "$ip"
}

# ufw_shadow_rules [TARGETS]: prints catch-all iptables INPUT rules targeting TARGETS (default: REJECT|DROP) that sit
# ahead of ufw-before-input and therefore shadow ufw. Returns 0 if at least one is found, 1 otherwise.
ufw_shadow_rules() {
  local targets="${1:-REJECT|DROP}" re="" rules="" line="" found=1
  re="^-A INPUT -j (${targets})( --reject-with [a-z0-9-]+)?$"
  have iptables || return 1
  rules="$(iptables -S INPUT 2>/dev/null)" || return 1
  grep -qxF -- '-A INPUT -j ufw-before-input' <<<"$rules" || return 1
  while IFS= read -r line; do
    [ "$line" = '-A INPUT -j ufw-before-input' ] && break
    if [[ $line =~ $re ]]; then
      printf '%s\n' "$line"
      found=0
    fi
  done <<<"$rules"
  return "$found"
}

# ufw_clear_shadow_reject: removes catch-all iptables INPUT REJECT rules sitting ahead of ufw-before-input (e.g.
# Oracle Cloud Ubuntu's stock /etc/iptables/rules.v4 rule) so ufw's allow rules actually take effect (#5123).
ufw_clear_shadow_reject() {
  local shadow="" line=""
  local -a args=()
  shadow="$(ufw_shadow_rules REJECT || true)"
  [ -n "$shadow" ] || return 0
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    read -r -a args <<<"${line#-A }"
    run iptables -D "${args[@]}"
    ok "iptables: removed catch-all INPUT rule ahead of ufw ($line)"
  done <<<"$shadow"
}

# run CMD...: runs it, or prints it in a dry run.
run() {
  if dry; then printf '    would run: %s\n' "$*"; return 0; fi
  "$@"
}

# write_whole FILE MODE [OWNER] < content: replaces FILE whole, the shell side of writeFileAtomic
# (kit/lib/writeatomic.cjs), the one way these scripts write a file a reader may look at meanwhile (the service, the
# app, a timer). The content goes into a temp file of its own beside FILE (the same folder, so the rename never crosses
# a file system), gets OWNER (user, user:group or :group, or --reference=FILE) and MODE before it is filled, is flushed
# to disk and renamed over FILE, and the folder is flushed too. A reader sees the old or the new content, never a
# cut-off file. A failure (or an INT, TERM or HUP while it writes) removes the temp file and leaves FILE as it was; it
# returns 1. Root writes into folders other users own, so no step follows a link: the temp file is made new (noclobber
# opens it O_EXCL, never a file or link someone put at its name) and kept open, owner and mode go to the open file
# (/proc/self/fd/3), not to whatever has its name by then, and the rename (mv -T) replaces a link at FILE, also one to
# a folder, instead of moving the file into it. Linux only (GNU mv, /proc), as every script that sources this file. The
# flush is an fsync of the one file and its folder (sync FILE), not sync -f, which would flush the whole file system.
# It writes also in a dry run: the caller decides.
write_whole() {
  local file="$1" mode="$2" own="${3:-}"
  if [ -z "$file" ] || [ -z "$mode" ]; then warn "write_whole FILE MODE [OWNER]" >&2; return 1; fi
  # OWNER is one argument for chown: an owner, or the one option it may be. Anything else with a dash is refused.
  case "$own" in --reference=?*) ;; -*) warn "write_whole: not an owner: $own" >&2; return 1 ;; esac
  (
    # A stop while the temp file is made waits until it has its name, so it is removed too.
    stop=""
    trap 'stop=129' HUP
    trap 'stop=130' INT
    trap 'stop=143' TERM
    umask 077
    tmp="$(mktemp -u "$(dirname -- "$file")/.$(basename -- "$file").XXXXXX")" || exit 1
    { set -C; exec 3>"$tmp"; } 2>/dev/null || exit 1
    trap 'rm -f -- "$tmp"' EXIT
    [ -z "$stop" ] || exit "$stop"
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM
    fd=/proc/self/fd/3
    [ -f "$fd" ] || exit 1
    case "$own" in
      '') ;;
      -*) chown "$own" -- "$fd" || exit 1 ;;
      *) chown -- "$own" "$fd" || exit 1 ;;
    esac
    chmod -- "$mode" "$fd" && cat >&3 || exit 1
    sync -- "$fd" 2>/dev/null || true
    exec 3>&-
    mv -fT -- "$tmp" "$file" || exit 1
    sync -- "$(dirname -- "$file")" 2>/dev/null || true
  )
}

# write_file DEST [MODE] [OWNER:GROUP] < content. Writes only when the content changed (CHANGED=1), else CHANGED=0.
# A dry run prints the difference instead. The content may also come through a pipe: lastpipe (above) runs write_file
# in the caller's shell there too, so CHANGED reaches the caller.
write_file() {
  local dest="$1" mode="${2:-0644}" own="${3:-root:root}" tmp
  tmp="$(mktemp)"
  cat >"$tmp"
  if [ -f "$dest" ] && cmp -s "$tmp" "$dest"; then
    CHANGED=0
    dry || { chmod "$mode" "$dest"; chown "$own" "$dest"; }
  elif dry; then
    CHANGED=1
    if [ -f "$dest" ]; then
      printf '    would change %s:\n' "$dest"
      diff -u "$dest" "$tmp" | sed -n '3,$p' | sed 's/^/      /' || true
    else
      printf '    would write %s (%s %s):\n' "$dest" "$mode" "$own"
      sed 's/^/      /' "$tmp"
    fi
  else
    mkdir -p "$(dirname "$dest")"
    write_whole "$dest" "$mode" "$own" <"$tmp"
    CHANGED=1
  fi
  rm -f "$tmp"
}
changed() { [ "$CHANGED" = 1 ]; }

# install_copy SRC DEST [MODE] [OWNER:GROUP]: write_file with the content of SRC.
install_copy() { local src="$1"; shift; write_file "$@" <"$src"; }

# set_env FILE KEY VALUE: one line KEY=VALUE in an env file (root 0600). Never prints the value. Returns 1 if unchanged.
set_env() {
  local file="$1" key="$2" value="$3"
  grep -qxF "$key=$value" "$file" 2>/dev/null && return 1
  if dry; then printf '    would set %s in %s\n' "$key" "$file"; return 0; fi
  { grep -v "^$key=" "$file" 2>/dev/null || true; printf '%s=%s\n' "$key" "$value"; } | write_whole "$file" 0600
}

# apt-get update that survives a package mirror in the middle of a sync (apt-update.sh next to this file).
APT_UPDATE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/apt-update.sh"

apt_install() {
  if dry; then printf '    would install: %s\n' "$*"; return 0; fi
  apt-get install -y -qq --no-install-recommends "$@" >/dev/null
}

# Memory of this machine in MiB, and a share of it ("60%" → MiB, "8G" stays as it is).
mem_mib() { awk '/^MemTotal:/ {print int($2 / 1024)}' /proc/meminfo; }
mem_share() {
  case "$1" in
    *%) echo "$(($(mem_mib) * ${1%\%} / 100))M" ;;
    *) echo "$1" ;;
  esac
}

# A setup without SSH (docs/deploy.md, "Without SSH"): the install reports its steps, sealed, to the setup relay, where
# the person's desktop app or the website's /setup page shows them (setup-report.mjs next to this file). Without a claim
# (/etc/taskdesk/claim), without node, in a dry run or when the relay is down it does nothing; it never fails the caller.
# setup_report ARGS...: one call of setup-report.mjs (join reads the code from stdin).
SETUP_REPORT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/setup-report.mjs"
setup_report() {
  if [ ! -s "${TASKDESK_CLAIM_FILE:-/etc/taskdesk/claim}" ] || [ ! -f "$SETUP_REPORT" ] || ! have node || dry; then return 0; fi
  local relay="${TASKDESK_SETUP_RELAY:-}"
  # The relay the user data named (bootstrap.sh keeps it in claim.env), also for a later run outside the bootstrap.
  # Most setups have no claim.env (the default relay): a sed on a missing file would end the caller's `set -e` script
  # here, silently, at its first setup step.
  local cenv="${TASKDESK_CLAIM_ENV:-/etc/taskdesk/claim.env}"
  [ -n "$relay" ] || [ ! -r "$cenv" ] || relay="$(sed -n 's/^TASKDESK_SETUP_RELAY=//p' "$cenv" | tail -1)"
  if [ -n "$relay" ]; then TASKDESK_SETUP_RELAY="$relay" timeout 30 node "$SETUP_REPORT" "$@" || true
  else timeout 30 node "$SETUP_REPORT" "$@" || true; fi
}

# metadata_guard DEPLOY_DIR: only root may ask the cloud's metadata service (169.254.169.254, fd00:ec2::254), where the
# user data (a setup token) and on some clouds the machine's credentials are; the agents' users may not. nftables, a
# table of its own (ufw untouched), loaded at every boot by taskdesk-metadata-guard.service. METADATA_GUARD=0: off.
metadata_guard() {
  local deploy="$1"
  if [ "${METADATA_GUARD:-1}" = 0 ]; then
    systemd_up && run systemctl disable --now taskdesk-metadata-guard.service >/dev/null 2>&1 || true
    ok "cloud metadata: open to every user (METADATA_GUARD=0)"
    return 0
  fi
  have nft || { [ -n "${_APT_UPDATED:-}" ] || run "$APT_UPDATE"; apt_install nftables; }
  install_copy "$deploy/taskdesk-metadata-guard.nft" /etc/taskdesk/metadata-guard.nft 0644
  install_copy "$deploy/taskdesk-metadata-guard.service" /etc/systemd/system/taskdesk-metadata-guard.service
  if dry; then return 0; fi
  if systemd_up; then
    systemctl daemon-reload
    systemctl enable taskdesk-metadata-guard.service >/dev/null 2>&1 || true
    systemctl restart taskdesk-metadata-guard.service || { warn "cloud metadata guard did not load (nft -f /etc/taskdesk/metadata-guard.nft)"; return 0; }
  else
    nft -f /etc/taskdesk/metadata-guard.nft || { warn "cloud metadata guard did not load"; return 0; }
  fi
  ok "cloud metadata (169.254.169.254): root only"
}
# setup_step <id> [text]: this step runs now; setup_done [text]: it is done. A step that fails in between is reported
# with the die message and the log's tail (setup_fail_trap sets the EXIT trap for that).
SR_STEP=""
setup_step() {
  SR_STEP="$1"
  shift
  setup_report step "$SR_STEP" running "$*"
}
setup_done() {
  if [ -n "$SR_STEP" ]; then setup_report step "$SR_STEP" "done" "$*"; fi
  SR_STEP=""
}
setup_on_exit() {
  local rc=$?
  if [ "$rc" != 0 ] && [ -n "$SR_STEP" ]; then setup_report step "$SR_STEP" failed "${DIE_MSG:-stopped (exit $rc)}"; fi
  return "$rc"
}
setup_fail_trap() { trap setup_on_exit EXIT; }
