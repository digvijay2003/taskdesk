# shellcheck shell=bash
# Taskdesk is being renamed to Dreamshift: every TASKDESK_* variable is also read as DREAMSHIFT_*. The bash twin of
# kit/lib/envalias.cjs (same rule, same record, same cases: kit/test/envalias.test.mjs runs both): sourced at the start
# of the shell scripts (scripts/server/lib.sh, install-server.sh, update-server.sh, install.sh, update-mac.sh,
# person-gateway.sh), which keep reading TASKDESK_*; scripts/bootstrap.sh carries a copy of the function (it is
# downloaded on its own), checked by the same test. TASKDESK_* stays readable forever.
# The new name wins when both are set and differ, except when only the old one changed since the last mirror (a
# child's override); a name left alone with its recorded value lost its partner on purpose (`env -u`) and goes too.
dreamshift_env_mirror() {
  local _h _n _s _o _n2 _t _v _oc _nc _seen _mark="" _list=""
  if command -v sha256sum >/dev/null 2>&1; then _h="sha256sum"; else _h="shasum -a 256"; fi
  _seen=",${_DREAMSHIFT_ENV_MIRROR:-},"
  for _n in $(compgen -e); do
    case "$_n" in
      TASKDESK_?*) _s="${_n#TASKDESK_}" ;;
      DREAMSHIFT_?*) _s="${_n#DREAMSHIFT_}" ;;
      *) continue ;;
    esac
    case " $_list " in *" $_s "*) ;; *) _list="$_list $_s" ;; esac
  done
  for _s in $(printf '%s\n' $_list | LC_ALL=C sort); do
    _t=""
    case "$_seen" in *",$_s:"*) _t="${_seen#*,"$_s":}"; _t="${_t%%,*}" ;; esac
    _o="TASKDESK_$_s"; _n2="DREAMSHIFT_$_s"
    if [ -n "${!_o+x}" ] && [ -n "${!_n2+x}" ]; then
      _v="${!_n2}"
      if [ "${!_o}" != "${!_n2}" ]; then
        _oc=1; _nc=1
        if [ -n "$_t" ]; then
          [ "$(printf '%s' "${!_o}" | $_h | cut -c1-8)" = "$_t" ] && _oc=0
          [ "$(printf '%s' "${!_n2}" | $_h | cut -c1-8)" = "$_t" ] && _nc=0
        fi
        [ "$_oc" = 1 ] && [ "$_nc" = 0 ] && _v="${!_o}"
      fi
    elif [ -n "${!_n2+x}" ]; then
      if [ -n "$_t" ] && [ "$(printf '%s' "${!_n2}" | $_h | cut -c1-8)" = "$_t" ]; then unset "$_n2"; continue; fi
      _v="${!_n2}"
    elif [ -n "${!_o+x}" ]; then
      if [ -n "$_t" ] && [ "$(printf '%s' "${!_o}" | $_h | cut -c1-8)" = "$_t" ]; then unset "$_o"; continue; fi
      _v="${!_o}"
    else
      continue
    fi
    export "$_o=$_v" "$_n2=$_v"
    _mark="$_mark,$_s:$(printf '%s' "$_v" | $_h | cut -c1-8)"
  done
  if [ -n "$_mark" ]; then export _DREAMSHIFT_ENV_MIRROR="${_mark#,}"; else unset _DREAMSHIFT_ENV_MIRROR; fi
}
