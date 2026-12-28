#!/bin/sh
# The official 1Password SDK for the iPhone app (ios/Dreamshift/OnePassword.swift runs it in a WKWebView): the exact
# version of package.json, fetched from the npm registry and checked against the sha512 in pnpm-lock.yaml, unpacked
# into ios/OnePasswordSDK/ (not in the repo, ~14 MB), together with server/vaultops.cjs (the code the Mac runs too).
# Run before xcodegen (ios/ci_scripts/ci_post_clone.sh, scripts/mobile-install.sh, the iOS workflows).
# An argument puts it elsewhere (scripts/onepassword-sdk-android.sh: the Android app's assets).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/ios/OnePasswordSDK}"
VERSION="$(sed -n 's/.*"@1password\/sdk": *"\([0-9.]*\)".*/\1/p' "$ROOT/package.json")"
[ -n "$VERSION" ] || { echo "No @1password/sdk version in package.json." >&2; exit 1; }
integrity() { # the sha512 of a package in pnpm-lock.yaml (hex)
  awk -v k="  '$1@$VERSION':" '$0 == k { getline; if (match($0, /sha512-[^}]*/)) print substr($0, RSTART + 7, RLENGTH - 7); exit }' "$ROOT/pnpm-lock.yaml" | base64 -d | od -An -v -tx1 | tr -d ' \n'
}
# server/vaultops.cjs runs on the iPhone too, but Xcode Cloud starts a TestFlight build only for changes under ios/:
# its hash in ios/vaultops.cjs.sha256 makes every change of it touch ios/ (server/itemlogins.test.ts checks it).
want_ops="$(tr -d ' \n' < "$ROOT/ios/vaultops.cjs.sha256")"
if command -v shasum >/dev/null 2>&1; then got_ops="$(shasum -a 256 "$ROOT/server/vaultops.cjs" | cut -d' ' -f1)"; else got_ops="$(sha256sum "$ROOT/server/vaultops.cjs" | cut -d' ' -f1)"; fi
[ "$want_ops" = "$got_ops" ] || { echo "server/vaultops.cjs changed: write its sha256 to ios/vaultops.cjs.sha256 (so the iPhone gets it)." >&2; exit 1; }
if [ -f "$OUT/.version" ] && [ "$(cat "$OUT/.version")" = "$VERSION" ]; then
  cp "$ROOT/server/vaultops.cjs" "$OUT/vaultops.cjs"
  echo "1Password SDK $VERSION in $OUT: up to date."
  exit 0
fi
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
for pkg in sdk sdk-core; do
  want="$(integrity "@1password/$pkg")"
  [ -n "$want" ] || { echo "No integrity for @1password/$pkg@$VERSION in pnpm-lock.yaml." >&2; exit 1; }
  curl -fsSL "https://registry.npmjs.org/@1password/$pkg/-/$pkg-$VERSION.tgz" -o "$TMP/$pkg.tgz"
  got="$(shasum -a 512 "$TMP/$pkg.tgz" 2>/dev/null | cut -d' ' -f1 || sha512sum "$TMP/$pkg.tgz" | cut -d' ' -f1)"
  [ "$got" = "$want" ] || { echo "@1password/$pkg-$VERSION.tgz does not match pnpm-lock.yaml." >&2; exit 1; }
  mkdir -p "$TMP/$pkg" && tar xzf "$TMP/$pkg.tgz" -C "$TMP/$pkg"
done
rm -rf "$OUT"
mkdir -p "$OUT/sdk" "$OUT/core"
cp "$TMP/sdk/package/dist/"*.js "$OUT/sdk/"
cp "$TMP/sdk-core/package/nodejs/core.js" "$TMP/sdk-core/package/nodejs/core_bg.wasm" "$OUT/core/"
cp "$ROOT/server/vaultops.cjs" "$OUT/vaultops.cjs"
echo "$VERSION" > "$OUT/.version"
echo "1Password SDK $VERSION in $OUT."
