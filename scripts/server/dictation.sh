#!/usr/bin/env bash
# Local speech to text on a server: whisper.cpp from a pinned release and its models, each checked by SHA-256
# (CLAUDE.md, supply chain). whisper-server goes to /usr/local/bin, the models to the service user's ~/.taskdesk/models;
# server/dictate.ts finds both and the mic then shows in every app. About 600 MB on disk; the model loads only while used.
#
#   sudo ./scripts/server/dictation.sh build     # whisper.cpp and the models only (scripts/install-server.sh runs this)
#   sudo ./scripts/server/dictation.sh install   # build, then turn local speech to text on: TASKDESK_DICTATION=1 in
#                                                # /etc/taskdesk/env; restarts Dreamshift only when it was off (=0)
#   sudo ./scripts/server/dictation.sh --from-request DATA   # the word the service left in DATA/dictation/request
#
# --from-request is what deploy/taskdesk-dictation.service runs when an admin clicks "Install local dictation" in
# Settings › Sessions (POST /api/server-dictation, server/serverdictation.ts). The only word it takes is `install`;
# nothing else from the request reaches a command. The result for the app: /var/lib/taskdesk-dictation/status.json.
# Safe to run again: a whisper-server of the pinned commit and models with the right checksum are kept.
#
# Tests source it with TD_DICTATION_LIB=1: then it only defines the functions below and runs nothing.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
# shellcheck source=scripts/dreamshift-paths.sh
. "$HERE/../dreamshift-paths.sh"

USER_NAME="${TASKDESK_USER:-taskdesk}"
HOME_DIR="${TASKDESK_HOME:-/home/$USER_NAME}"
# The service user's own folder: ~/.dreamshift once moved (the old name is then a link, which own_dir refuses).
USER_DATA="$(td_pick "$HOME_DIR/.taskdesk" "$HOME_DIR/.dreamshift")"
ENV_FILE="${TASKDESK_ENV_FILE:-/etc/taskdesk/env}"
STATE_DIR="${TASKDESK_DICTATION_STATE:-/var/lib/taskdesk-dictation}"
STATUS="$STATE_DIR/status.json"

WHISPER_TAG=v1.9.5
WHISPER_COMMIT=d1be6fde11ac6e0407606b4e42fe72d34add8037
HF_WHISPER="https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1"
HF_VAD="https://huggingface.co/ggml-org/whisper-vad/resolve/9ffd54a1e1ee413ddf265af9913beaf518d1639b"
WHISPER_MODEL=ggml-large-v3-turbo-q5_0.bin
WHISPER_MODEL_SHA=394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2
VAD_MODEL=ggml-silero-v5.1.2.bin
VAD_MODEL_SHA=29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf

as_user() { sudo -u "$USER_NAME" -H env PATH="$HOME_DIR/.local/bin:/usr/local/bin:/usr/bin:/bin" "$@"; }

# A folder the service user owns, made without following a link (the same rule as user_dir in install-server.sh).
own_dir() {  # own_dir MODE PATH
  local mode="$1" p="$2" parent name
  parent="$(dirname -- "$p")"
  name="$(basename -- "$p")"
  (
    cd -P -- "$parent" 2>/dev/null || exit 1
    [ "$(pwd -P)" = "$parent" ] || exit 1
    [ ! -L "$name" ] || exit 1
    [ -d "$name" ] || mkdir -m "$mode" -- "$name"
    [ -d "$name" ] && [ ! -L "$name" ] || exit 1
    chmod "$mode" -- "$name"
    chown -h "$USER_NAME:$USER_NAME" -- "$name"
  )
}

# apt waits for its lock (unattended-upgrades often holds it) instead of failing. The package lists first: on a fresh
# server (or one whose lists are old) `install` alone does not find cmake. apt-update.sh survives a mirror mid-sync.
apt_install() {
  "$HERE/apt-update.sh" -o DPkg::Lock::Timeout="${APT_LOCK_WAIT:-900}" >/dev/null || warn "apt-get update failed: trying the install with the package lists from before"
  apt-get -o DPkg::Lock::Timeout="${APT_LOCK_WAIT:-900}" install -y -qq "$@" >/dev/null
}

# One model file: download to .part, check, then move into place (a bad or cut download never stays). The folder is
# the service user's, so every step in it runs as that user: root never checks, moves or deletes a path there (a link
# the user swaps in between could point root's mv or rm anywhere).
fetch_model() {  # fetch_model URL FILE SHA256
  local dir="$USER_DATA/models"
  if echo "$3  $dir/$2" | as_user sha256sum -c --status 2>/dev/null; then return 0; fi
  as_user curl -fsSL --retry 3 -o "$dir/$2.part" "$1" || { as_user rm -f -- "$dir/$2.part"; return 1; }
  if ! echo "$3  $dir/$2.part" | as_user sha256sum -c --status 2>/dev/null; then
    as_user rm -f -- "$dir/$2.part"
    warn "$2: checksum does not match, not used"
    return 1
  fi
  as_user mv -fT -- "$dir/$2.part" "$dir/$2"
}

# whisper.cpp and the models. Returns 1 (with a line on why) when speech to text cannot work after it.
build() {
  local free wdir
  free="$(df -Pm "$HOME_DIR" | awk 'NR==2{print $4}')"
  if [ "${free:-0}" -lt 2048 ]; then
    REASON="Under 2 GB free disk (the model needs about 600 MB). Free up space, then try again."
    warn "skipped: under 2 GB free disk (the model needs about 600 MB); the apps hide the mic until there is room"
    return 1
  fi
  if [ ! -x /usr/local/bin/whisper-server ] || [ "$(cat /usr/local/lib/taskdesk-whisper.commit 2>/dev/null)" != "$WHISPER_COMMIT" ]; then
    if ! have cmake && ! apt_install cmake; then
      REASON="cmake did not install (apt-get). The output: journalctl -u taskdesk-dictation."
      warn "cmake did not install; local speech to text stays off"
      return 1
    fi
    wdir="$(mktemp -d)"
    if git -c advice.detachedHead=false clone -q --depth 1 --branch "$WHISPER_TAG" https://github.com/ggml-org/whisper.cpp "$wdir/w" \
      && [ "$(git -C "$wdir/w" rev-parse HEAD)" = "$WHISPER_COMMIT" ] \
      && cmake -S "$wdir/w" -B "$wdir/w/build" -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF -DBUILD_SHARED_LIBS=OFF >/dev/null \
      && cmake --build "$wdir/w/build" -j "$(nproc)" --target whisper-server >/dev/null; then
      install -m 0755 "$wdir/w/build/bin/whisper-server" /usr/local/bin/whisper-server
      install -d /usr/local/lib && echo "$WHISPER_COMMIT" >/usr/local/lib/taskdesk-whisper.commit
      rm -rf "$wdir"
    else
      rm -rf "$wdir"
      REASON="whisper.cpp $WHISPER_TAG did not build. The output: journalctl -u taskdesk-dictation."
      warn "whisper.cpp $WHISPER_TAG did not build (or its commit is not $WHISPER_COMMIT); local speech to text stays off"
      return 1
    fi
  fi
  if ! own_dir 0700 "$USER_DATA" || ! own_dir 0700 "$USER_DATA/models"; then
    REASON="$USER_DATA/models is not a plain folder."
    warn "$USER_DATA/models is not a plain folder: the models were not downloaded"
    return 1
  fi
  fetch_model "$HF_WHISPER/$WHISPER_MODEL" "$WHISPER_MODEL" "$WHISPER_MODEL_SHA" || {
    REASON="The speech model did not download. Try again later."
    warn "the speech model did not download; the next update tries again"
    return 1
  }
  fetch_model "$HF_VAD/$VAD_MODEL" "$VAD_MODEL" "$VAD_MODEL_SHA" || warn "the voice detector did not download (speech to text works without it)"
  ok "whisper.cpp $WHISPER_TAG and the large-v3-turbo model: speech to text works without a key"
}

# Sets TASKDESK_DICTATION=1 in the env file (every older line of it goes). Prints `was-off` when the service ran with
# it off (=0, the last line wins as in systemd), so only then it needs a restart. The file stays root's, 0600.
env_on() {
  local file="$1" before tmp
  before="$(sed -n 's/^[[:space:]]*TASKDESK_DICTATION=//p' "$file" 2>/dev/null | tail -1 | tr -d '"'"'"' \r')"
  [ "$before" = 1 ] && [ "$(grep -c '^[[:space:]]*TASKDESK_DICTATION=' "$file")" = 1 ] && return 0
  tmp="$(mktemp "$file.XXXXXX")"
  { grep -v '^[[:space:]]*TASKDESK_DICTATION=' "$file" 2>/dev/null || true; printf 'TASKDESK_DICTATION=1\n'; } >"$tmp"
  chmod 0600 "$tmp"
  [ "$(id -u)" = 0 ] && chown root:root "$tmp"
  mv -f "$tmp" "$file"
  [ "$before" = 0 ] && echo was-off
  return 0
}

# Reads the one word the service left in DATA/dictation/request, then deletes the file. Prints the word only when it
# is an allowed one. The folder is the service's: root first goes into it (cd -P, then checks it really is
# DATA/dictation and no link), and from there only touches the name `request` in that folder. A swap of a path
# after the check cannot point root anywhere else: the folder it is in stays the one it checked. Never through a link,
# never blocking on a fifo. Whatever is in the way (a link instead of the folder, a folder or fifo named request) is
# renamed aside, so the path unit does not start this again and again; the app then reads "failed".
take_request() {  # take_request DATA
  # A unit from before the Dreamshift move names /srv/taskdesk/data, by then root's link: its folder's real name.
  local data word=""
  data="$(td_canon "$1")"
  [ -n "$data" ] || { warn "--from-request needs the service's data folder" >&2; return 1; }
  [ -e "$data/dictation" ] || [ -L "$data/dictation" ] || return 0
  if [ -L "$data/dictation" ] || [ ! -d "$data/dictation" ]; then
    # A link (or no folder) where the request folder belongs: PathExists would follow it and start this unit over and
    # over. Renamed aside inside DATA (rename never follows a link); DATA is the service's, so go into it first too.
    ( cd -P -- "$data" 2>/dev/null && [ "$(pwd -P)" = "$data" ] && mv -fT -- dictation "dictation.refused.$(date +%s)" ) || true
    warn "$data/dictation is not a plain folder: refused and moved aside" >&2
    status failed "The request folder $data/dictation was not a plain folder (a link?): refused. Click Install again."
    return 0
  fi
  word="$(
    cd -P -- "$data/dictation" 2>/dev/null || exit 0
    [ "$(pwd -P)" = "$data/dictation" ] || exit 0
    if [ -f request ] && [ ! -L request ]; then
      # shellcheck disable=SC2018
      dd if=request iflag=nofollow,nonblock bs=32 count=1 status=none 2>/dev/null | tr -dc 'a-z' || true
    fi
    # A name, not a path: unlinks the entry in this folder only (a link itself, never what it points to).
    if [ -L request ] || [ -f request ] || [ -p request ] || [ -S request ]; then
      rm -f -- request
    elif [ -e request ]; then
      mv -fT -- request ".request.refused.$$" 2>/dev/null || true
    fi
  )" || word=""
  case "$word" in install) printf '%s' "$word" ;; esac
  return 0
}

# The file for the app (server/serverdictation.ts reads it): state running | done | failed, a message, when.
status() {  # status STATE MESSAGE
  [ -d "$STATE_DIR" ] || return 0
  local tmp
  tmp="$(mktemp "$STATE_DIR/status.XXXXXX")"
  jq -n --arg state "$1" --arg message "$2" --argjson at "$(date +%s)" '{state: $state, message: $message, at: $at}' >"$tmp"
  chmod 0644 "$tmp"
  mv -f "$tmp" "$STATUS"
}

[ "${TD_DICTATION_LIB:-0}" = 1 ] && return 0

need_root
ACTION="${1:-}"
if [ "$ACTION" = --from-request ]; then
  ACTION="$(take_request "${2:-}")" || exit 1
  [ -n "$ACTION" ] || exit 0
fi
REASON=""
case "$ACTION" in
  build)
    build || exit 1
    ;;
  install)
    install -d -m 0755 -o root -g root "$STATE_DIR"
    exec 9>"$STATE_DIR/lock"
    flock -w 600 9 || die "another run did not end within 10 minutes"
    status running "Installing whisper.cpp and the speech model (a few minutes)."
    # Any other stop (an error, a kill) leaves no "running" behind for the app.
    # shellcheck disable=SC2154 # rc is set inside the trap itself
    trap 'rc=$?; [ "$rc" = 0 ] || [ -n "$REASON" ] || status failed "The install stopped with an error (exit $rc). The output: journalctl -u taskdesk-dictation."' EXIT
    step "Speech to text"
    if ! build; then
      REASON="${REASON:-The install stopped.}"
      status failed "$REASON"
      exit 1
    fi
    was="$(env_on "$ENV_FILE")"
    if [ "$was" = was-off ]; then
      # It was off (TASKDESK_DICTATION=0): the service reads that at start. The admin asked for it now, like Update now:
      # working tasks resume after the restart. Without systemd (or a service that does not run) nothing restarts, and
      # the status says so instead of "on".
      if systemd_up && systemctl is-active --quiet taskdesk; then
        status running "Installed. Restarting Dreamshift to turn it on."
        if ! systemctl restart taskdesk; then
          REASON="Installed, but Dreamshift did not restart: speech to text stays off until it does (sudo systemctl restart taskdesk)."
          status failed "$REASON"
          exit 1
        fi
        ok "Dreamshift restarted: local speech to text is on"
      else
        status "done" "Installed (whisper.cpp $WHISPER_TAG). Dreamshift was not restarted: speech to text turns on at its next start."
        ok "installed; TASKDESK_DICTATION was 0: it turns on when Dreamshift starts next"
        exit 0
      fi
    fi
    status "done" "Local speech to text is on (whisper.cpp $WHISPER_TAG)."
    ;;
  *)
    echo "usage: $0 build | install | --from-request DATA" >&2
    exit 2
    ;;
esac
