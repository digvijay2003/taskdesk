#!/bin/sh
# The Dreamshift network for the iPhone app (docs/mesh.md, "The client contract"): mesh/mobile built with gomobile into
# ios/DreamshiftNet.xcframework (not in the repo, ~40 MB; ios/Dreamshift/MeshNet.swift calls it). Go and gomobile come
# from scripts/mesh-go.sh (pinned, checked). Needs a Mac with Xcode (cgo for iOS).
# Run before xcodegen (ios/ci_scripts/ci_post_clone.sh, scripts/mobile-install.sh, the iOS workflows). Builds again
# only when mesh/ or these scripts changed (the hash in the framework's .stamp).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/ios/DreamshiftNet.xcframework"
. "$ROOT/scripts/mesh-go.sh"
STAMP="$(mesh_stamp scripts/mesh-ios.sh)"
if [ -f "$OUT/.stamp" ] && [ "$(cat "$OUT/.stamp")" = "$STAMP" ]; then
  echo "DreamshiftNet.xcframework: up to date."
  exit 0
fi
[ "$(uname -s)" = Darwin ] || { echo "The iPhone's Dreamshift network builds on a Mac with Xcode only." >&2; exit 1; }
command -v xcrun >/dev/null 2>&1 || { echo "Needs Xcode (xcrun)." >&2; exit 1; }
mesh_go
WORK="$(mktemp -d)"
(cd "$ROOT/mesh" && gomobile bind -target ios,iossimulator -iosversion 17.0 -trimpath -ldflags='-s -w' -o "$WORK/DreamshiftNet.xcframework" ./mobile)
rm -rf "$OUT"
mv "$WORK/DreamshiftNet.xcframework" "$OUT"
rm -rf "$WORK"
echo "$STAMP" > "$OUT/.stamp"
echo "DreamshiftNet.xcframework built with Go $GO_VERSION."
