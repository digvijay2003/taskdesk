#!/bin/bash
# Cua Driver upkeep on a Mac (install.sh, and update-mac.sh on runs with nothing new of Dreamshift). Never fails the caller.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ok() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
[ "$(uname)" = Darwin ] || exit 0
# Keep it current: an old driver misses background-input fixes (Open panels, Electron), and agents then fail on steps a
# newer one does. Once a day, the newest stable release that is out for 3 days (scripts/cua-update.mjs) through the same
# official installer, pinned to that version. The running daemon (`cua-driver serve`) keeps the old binary: it is
# stopped once no agent session uses Cua Driver, and the next session starts the new one. TASKDESK_CUA_UPDATE=0 turns it off.
CUA_CHECKED="$HOME/.taskdesk/cua-update-checked"; CUA_RESTART="$HOME/.taskdesk/cua-restart-pending"
if [ "${TASKDESK_CUA:-1}" != 0 ] && [ "${TASKDESK_CUA_UPDATE:-1}" != 0 ] && [ -x "$HOME/.local/bin/cua-driver" ] \
  && [ -z "$(find "$CUA_CHECKED" -mtime -1 2>/dev/null)" ]; then
  date > "$CUA_CHECKED"
  CUA_HAVE="$("$HOME/.local/bin/cua-driver" --version 2>/dev/null | awk '{print $NF; exit}')"
  CUA_NEXT="$(node "$ROOT/scripts/cua-update.mjs" "$CUA_HAVE" 2>/dev/null || true)"
  if [ -n "$CUA_NEXT" ]; then
    echo "Updating Cua Driver $CUA_HAVE → $CUA_NEXT"
    # Bounded: a hung download or installer must never stop the update job (launchd starts no run while one goes on).
    if CUA_INSTALLER="$(curl -fsSL --max-time 60 https://cua.ai/driver/install.sh)" \
      && CUA_DRIVER_RS_VERSION="$CUA_NEXT" perl -e 'alarm shift; exec @ARGV' 600 /bin/bash -c "$CUA_INSTALLER" -- --no-connect --no-test --no-modify-path </dev/null >"$HOME/.taskdesk/cua-install.log" 2>&1; then
      date > "$CUA_RESTART"; ok "Cua Driver: updated to $CUA_NEXT"
    else warn "Cua Driver: update to $CUA_NEXT failed, see ~/.taskdesk/cua-install.log (trying again tomorrow)"
    fi
  fi
fi
if [ -f "$CUA_RESTART" ] && ! pgrep -f "cua-driver mcp" >/dev/null 2>&1; then
  "$HOME/.local/bin/cua-driver" stop >/dev/null 2>&1 || true
  rm -f "$CUA_RESTART"; ok "Cua Driver: old daemon stopped, the next session starts the new version"
fi
