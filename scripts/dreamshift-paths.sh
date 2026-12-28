# shellcheck shell=bash
# The Dreamshift folder names for the shell scripts (sourced by scripts/install-server.sh and
# scripts/server/dictation.sh). The same rule as `pick` in kit/lib/dreamshift-paths.cjs (its test
# runs both on every state): the new name once the old one is our link to it, the old name while it is a folder of its
# own, the new name when only it is there, else the old name. The moves themselves are done by
# kit/lib/dreamshift-paths.cjs, only while the service is stopped. docs/dreamshift-paths.md.

# td_pick OLD NEW: prints the folder to use.
td_pick() {
  local old="$1" new="$2" a b
  if [ -L "$old" ]; then
    a="$(cd -P -- "$old" 2>/dev/null && pwd -P)" || a=""
    b="$(cd -P -- "$new" 2>/dev/null && pwd -P)" || b=""
    if [ -n "$a" ] && [ "$a" = "$b" ]; then printf '%s\n' "$new"; else printf '%s\n' "$old"; fi
  elif [ -e "$old" ]; then
    printf '%s\n' "$old"
  elif [ -d "$new" ] && [ ! -L "$new" ]; then
    printf '%s\n' "$new"
  else
    printf '%s\n' "$old"
  fi
}

# td_canon PATH: PATH with a server folder's old name (/etc, /srv, /opt/taskdesk) put as its new one, once the old
# name is the link the move left there (owned like /etc, /srv and /opt themselves: by root). For root scripts that
# check a folder has no link in it (cd -P, pwd -P): a path a unit names with the old name then passes, and any other
# link still fails the check. TD_ROOT: a test root in front of the three.
td_canon() {
  local p="$1" d old new
  for d in /etc /srv /opt; do
    old="${TD_ROOT:-}$d/taskdesk" new="${TD_ROOT:-}$d/dreamshift"
    case "$p" in
      "$old" | "$old"/*)
        if [ -L "$old" ] && [ "$(stat -c %u -- "$old" 2>/dev/null)" = "$(stat -c %u -- "${TD_ROOT:-}$d" 2>/dev/null)" ] \
          && [ "$(td_pick "$old" "$new")" = "$new" ]; then
          p="$new${p#"$old"}"
        fi ;;
    esac
  done
  printf '%s\n' "$p"
}
