#!/usr/bin/env bash
# Checks the ids of a built iPhone app (an .xcarchive from .github/workflows/testflight.yml) before it goes out. An
# installed app is known by these: a changed bundle id makes the update a new app, a changed Keychain group, App Group
# or URL scheme loses its data or its links. The Xcode targets and folders may change their names (ios/Dreamshift*,
# the rename from Taskdesk); these never do.
#   scripts/ios-archive-check.sh <archive or .app> <bundle id>
# Signed archives also have their entitlements checked; an unsigned one (the dry run) only its Info.plists.
# Reads plists with PlistBuddy on a Mac, else Python's plistlib (scripts/ios-archive-check.test.mjs runs it on Linux).
set -euo pipefail
src="${1:?archive or .app}"
bundle="${2:?bundle id}"
if [ -d "$src/Products/Applications" ]; then app="$(ls -d "$src"/Products/Applications/*.app | head -1)"; else app="$src"; fi
[ -d "$app" ] || { echo "::error::No app in $src"; exit 1; }

fails=0
fail() { echo "::error::$1"; fails=$((fails + 1)); }
ok() { echo "- $1"; }

# The value at a path of keys (a number for an array index), or nothing; arrays print one entry per line.
plist() {
  local file="$1" key="$2"
  if [ -x /usr/libexec/PlistBuddy ]; then
    local out
    out="$(/usr/libexec/PlistBuddy -c "Print :$key" "$file" 2>/dev/null)" || return 0
    # Arrays print as "Array {", one entry per line, "}".
    if [[ "$out" == "Array {"* ]]; then printf '%s\n' "$out" | sed '1d;$d' | sed 's/^ *//'; else printf '%s\n' "$out"; fi
  else
    python3 -I -c '
import plistlib, sys
v = plistlib.load(open(sys.argv[1], "rb"))
for k in sys.argv[2].split(":"):
    try: v = v[int(k)] if isinstance(v, list) else v[k]
    except (KeyError, IndexError, ValueError, TypeError): sys.exit(0)
print("\n".join(map(str, v)) if isinstance(v, list) else v)
' "$file" "$key"
  fi
}
has_line() { grep -qxF -- "$2" <<< "$1"; }
ends_with() { [[ "$1" == *"$2" ]]; }

info="$app/Info.plist"
id="$(plist "$info" CFBundleIdentifier)"
[ "$id" = "$bundle" ] && ok "app: $id" || fail "The app's bundle id is '$id', not $bundle"
name="$(plist "$info" CFBundleDisplayName)"
[ "$name" = Dreamshift ] && ok "name: $name" || fail "The app's display name is '$name', not Dreamshift"
schemes="$(plist "$info" CFBundleURLTypes:0:CFBundleURLSchemes)"
if has_line "$schemes" taskdesk && has_line "$schemes" dreamshift; then ok "links: taskdesk:// and dreamshift://"; else fail "The app's URL schemes are '$(tr '\n' ' ' <<< "$schemes")', not taskdesk and dreamshift"; fi
ends_with "$(plist "$info" TDPushKeychainGroup)" "$bundle.push" && ok "push Keychain group: $bundle.push" || fail "TDPushKeychainGroup is not …$bundle.push"
ends_with "$(plist "$info" TDPasswordsKeychainGroup)" "$bundle.passwords" && ok "passwords Keychain group: $bundle.passwords" || fail "TDPasswordsKeychainGroup is not …$bundle.passwords"
[ "$(plist "$info" TDShareGroup)" = "group.$bundle" ] && ok "App Group: group.$bundle" || fail "TDShareGroup is not group.$bundle"
has_line "$(plist "$info" BGTaskSchedulerPermittedIdentifiers)" dev.taskdesk.refresh && ok "background refresh: dev.taskdesk.refresh" || fail "BGTaskSchedulerPermittedIdentifiers has no dev.taskdesk.refresh"

# The extensions: by their bundle id, whatever their folder is called.
for suffix in notify autofill share; do
  found=""
  for ext in "$app"/PlugIns/*.appex; do
    [ -f "$ext/Info.plist" ] || continue
    [ "$(plist "$ext/Info.plist" CFBundleIdentifier)" = "$bundle.$suffix" ] && found="$ext"
  done
  if [ -n "$found" ]; then ok "extension: $bundle.$suffix ($(basename "$found"))"; else fail "No extension with the bundle id $bundle.$suffix in $app/PlugIns"; fi
done

# Entitlements, when signed: the default Keychain group and the shared ones, the App Group.
if command -v codesign >/dev/null && codesign -d "$app" >/dev/null 2>&1; then
  ent="$(mktemp)"
  codesign -d --entitlements - --xml "$app" > "$ent" 2>/dev/null
  groups="$(plist "$ent" keychain-access-groups)"
  for g in "$bundle" "$bundle.push" "$bundle.passwords"; do
    grep -q -- "\.$g\$" <<< "$groups" && ok "entitlement: Keychain group …$g" || fail "The signed app's Keychain groups have no …$g"
  done
  has_line "$(plist "$ent" com.apple.security.application-groups)" "group.$bundle" && ok "entitlement: App Group group.$bundle" || fail "The signed app's App Groups have no group.$bundle"
  rm -f "$ent"
else
  ok "unsigned: entitlements not checked"
fi

[ "$fails" = 0 ] || { echo "$fails id check(s) failed: an installed app would not update to this build as the same app."; exit 1; }
echo "All ids as before."
