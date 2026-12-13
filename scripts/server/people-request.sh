#!/usr/bin/env bash
# Adds the person an admin asked for in the app (Settings › People, POST /api/people-admin), run as root by
# deploy/taskdesk-people.service when the service leaves <data>/people/request.json (server/addperson.ts has the
# other half). The file comes from the unprivileged service, so nothing in it is trusted: it is read without following
# a link, deleted at once, and every field is checked here again with the rules of scripts/add-person.sh.
#
#   people-request.sh [DATA]        # DATA: the service's data folder (default /srv/taskdesk/data)
#
# What it does: scripts/add-person.sh (Linux user, people.json, gateway), then scripts/install-server.sh with
# TASKDESK_MULTIPLAYER=1 (the new home becomes writable for the service, which restarts once; working tasks resume),
# and on a Taskdesk network server scripts/server/mesh.sh --join (the person's first invite link, valid 30 minutes).
# The result for the app: /var/lib/taskdesk-people/status.json {rid, state: running|done|failed, id, name, code?,
# message?, at} and the run's output in last.log next to it.
#
# For tests only (TASKDESK_PEOPLE_TEST=1: not root, other places): TASKDESK_PEOPLE_STATE, TASKDESK_PEOPLE_JSON,
# TASKDESK_PEOPLE_ADD, TASKDESK_PEOPLE_INSTALL, TASKDESK_PEOPLE_MESH, TASKDESK_PEOPLE_ENV.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
TEST="${TASKDESK_PEOPLE_TEST:-}"
[ "$TEST" = 1 ] || need_root

DATA="${1:-/srv/taskdesk/data}"
STATE="${TASKDESK_PEOPLE_STATE:-/var/lib/taskdesk-people}"
PEOPLE="${TASKDESK_PEOPLE_JSON:-$DATA/people.json}"
ADD="${TASKDESK_PEOPLE_ADD:-$ROOT/scripts/add-person.sh}"
INSTALL="${TASKDESK_PEOPLE_INSTALL:-$ROOT/scripts/install-server.sh}"
MESH="${TASKDESK_PEOPLE_MESH:-$ROOT/scripts/server/mesh.sh}"
ENV_FILE="${TASKDESK_PEOPLE_ENV:-/etc/taskdesk/env}"
REQ="$DATA/people/request.json"
STATUS="$STATE/status.json"
LOG="$STATE/last.log"
RESERVED=" company agent all me owner nobody system taskdesk admin "

# The service owns $DATA/people: never through a link (a link in its place could point root anywhere).
{ [ ! -L "$DATA" ] && [ -d "$DATA/people" ] && [ ! -L "$DATA/people" ]; } || die "$DATA/people is missing or a link: refused"
# The status holds an invite link: only root and the service's group may read it (never the people's own Linux users).
if [ -n "$TEST" ]; then GRP=""; else GRP="taskdesk"; fi
install -d -m 0750 ${GRP:+-o root -g "$GRP"} "$STATE"
exec 9>"$STATE/lock"
flock -w 3600 9 || die "another run did not end within an hour"
# The wait above can be long: look at the folder again now, and work inside the real one (a swapped-in link ends here).
[ ! -L "$DATA/people" ] && cd -P -- "$DATA/people" 2>/dev/null && [ "$(pwd -P)" = "$(cd -P -- "$DATA" && pwd -P)/people" ] || die "$DATA/people changed while waiting: refused"
REQ="$PWD/request.json"

[ -f "$REQ" ] && [ ! -L "$REQ" ] || { rm -f -- "$REQ"; exit 0; }
# One small file, read without following a link and without blocking on a fifo; then it is gone.
TEXT="$(dd if="$REQ" iflag=nofollow,nonblock bs=4096 count=1 status=none 2>/dev/null)" || TEXT=""
rm -f -- "$REQ"
[ -n "$TEXT" ] || exit 0

now_ms() { echo $(($(date +%s) * 1000)); }
# status STATE ID NAME MESSAGE [CODE]: the file for the app, written whole and moved into place.
RID=""
status() {
  local tmp
  tmp="$(mktemp "$STATE/status.XXXXXX")"
  jq -n --arg rid "$RID" --arg state "$1" --arg id "$2" --arg name "$3" --arg message "$4" --arg code "${5:-}" --argjson at "$(now_ms)" \
    '{rid: $rid, state: $state, id: $id, name: $name, at: $at}
     + (if $message == "" then {} else {message: $message} end)
     + (if $code == "" then {} else {code: $code} end)' >"$tmp"
  chmod 0640 "$tmp"
  [ -z "$GRP" ] || chgrp "$GRP" "$tmp"
  mv -f "$tmp" "$STATUS"
}
ID="" NAME=""
fail() {
  local tail=""
  [ -f "$LOG" ] && tail="$(tail -n 12 "$LOG" | sed 's/\x1b\[[0-9;]*m//g')"
  status failed "$ID" "$NAME" "$1${tail:+
$tail}"
  die "$1"
}

# Every field again, with add-person.sh's own rules; an odd request is refused, never repaired.
field() { printf '%s' "$TEXT" | jq -er "$1" 2>/dev/null; }
RID="$(field '.rid | select(type == "string" and test("^[0-9a-f]{8,32}$"))')" || { RID=""; fail "the request has no valid id"; }
ID="$(field '.id | select(type == "string" and test("^[a-z][a-z0-9-]{0,29}$"))')" || fail "the request has no valid person id"
NAME="$(field '.name | select(type == "string" and length >= 1 and length <= 40 and (test("[[:cntrl:]]") | not) and (test("^[\\s-]") | not))')" || fail "the request has no valid name"
LOGIN="$(field '.login | select(type == "string" and length <= 200 and test("^[^\\s,[:cntrl:]-][^\\s,[:cntrl:]]*@[^\\s,[:cntrl:]]+$"))')" || fail "the request has no valid login"
ADMIN="$(field '.admin | select(type == "boolean") | tostring')" || fail "the request has no valid admin flag"
REQ_MESH="$(field '.mesh | select(type == "boolean") | tostring')" || fail "the request has no valid network flag"
case "$RESERVED" in *" $ID "*) fail "the id $ID is reserved" ;; esac
status running "$ID" "$NAME" "Adding $NAME"

# The server's own network decides how the person signs in: the request only says what the app saw.
SERVER_MESH=false
grep -q '^TASKDESK_MESH_CONTROL=' "$ENV_FILE" 2>/dev/null && SERVER_MESH=true
[ "$REQ_MESH" = "$SERVER_MESH" ] || fail "the server's network changed since the request was made: ask again"
if [ "$SERVER_MESH" = true ] && [ "$LOGIN" != "$ID@taskdesk.invalid" ]; then fail "on the Taskdesk network the login is $ID@taskdesk.invalid"; fi

if [ -f "$PEOPLE" ]; then
  jq -e '.people | type == "array"' "$PEOPLE" >/dev/null 2>&1 || fail "$PEOPLE is not {\"people\": [...]}"
  if jq -e --arg id "$ID" --arg l "$LOGIN" '.people[] | select(.id == $id or ((.logins // []) | map(ascii_downcase) | index($l | ascii_downcase)))' "$PEOPLE" >/dev/null; then
    fail "$ID or this login is in people.json already"
  fi
fi

: >"$LOG"
chmod 0640 "$LOG"
ARGS=("$ID" --login "$LOGIN" --name "$NAME")
[ "$ADMIN" = true ] && ARGS+=(--admin)

echo "== add-person.sh ${ARGS[*]}" >>"$LOG"
"$ADD" "${ARGS[@]}" >>"$LOG" 2>&1 || fail "add-person.sh failed"
# The service needs the new home writable and reads people.json again: install-server.sh refreshes its drop-in and
# restarts it (this run is a unit of its own, so the restart does not end it).
echo "== install-server.sh (TASKDESK_MULTIPLAYER=1)" >>"$LOG"
TASKDESK_MULTIPLAYER=1 "$INSTALL" >>"$LOG" 2>&1 || fail "install-server.sh failed"

CODE=""
if [ "$SERVER_MESH" = true ]; then
  echo "== mesh.sh --join $ID --raw" >>"$LOG"
  CODE="$("$MESH" --join "$ID" --raw 2>>"$LOG" | tail -n 1)" || fail "could not make the invite link"
  case "$CODE" in taskdesk://join\?*) ;; *) fail "mesh.sh made no invite link" ;; esac
fi
status done "$ID" "$NAME" "" "$CODE"
ok "$NAME added ($ID)"
