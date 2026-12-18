#!/bin/sh
# The Dreamshift network for the Android app (docs/mesh.md, "The client contract"): builds the gomobile package
# mesh/mobile into android/app/build/mesh/taskdesk-net.aar (not in git), which the app links (MeshNode.kt). Go and
# gomobile come from scripts/mesh-go.sh: the exact Go of mesh/go.mod checked by SHA-256, gomobile and gobind at the
# tool versions of mesh/go.mod, so nothing outside the lockfile is fetched.
# Needs ANDROID_HOME and the NDK pinned below in $ANDROID_HOME/ndk (installed with the SDK's sdkmanager when missing;
# MESH_NDK_HOME overrides it, an inherited ANDROID_NDK_HOME does not, so CI images with another NDK still build with
# this one). The Android workflows run it before Gradle. Builds again only when mesh/ or these scripts changed.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/android/app/build/mesh"
NDK_VERSION="29.0.14206865"
. "$ROOT/scripts/mesh-go.sh"
STAMP="$(mesh_stamp scripts/mesh-android.sh)"
if [ -f "$OUT/taskdesk-net.aar" ] && [ -f "$OUT/.stamp" ] && [ "$(cat "$OUT/.stamp")" = "$STAMP" ]; then
  echo "taskdesk-net.aar: up to date."
  exit 0
fi
: "${ANDROID_HOME:=${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
ANDROID_NDK_HOME="${MESH_NDK_HOME:-$ANDROID_HOME/ndk/$NDK_VERSION}"
export ANDROID_HOME ANDROID_NDK_HOME
SDKMANAGER="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
if [ ! -d "$ANDROID_NDK_HOME" ] && [ "$ANDROID_NDK_HOME" = "$ANDROID_HOME/ndk/$NDK_VERSION" ] && [ -x "$SDKMANAGER" ]; then
  echo "Installing the Android NDK $NDK_VERSION"
  yes | "$SDKMANAGER" "ndk;$NDK_VERSION" > /dev/null
fi
if [ ! -d "$ANDROID_NDK_HOME" ]; then
  echo "No Android NDK at $ANDROID_NDK_HOME. Install it: sdkmanager \"ndk;$NDK_VERSION\"" >&2
  exit 1
fi
mesh_go
mkdir -p "$OUT"
rm -f "$OUT/.stamp"
# ts_omit_logtail: no log uploader (it needs a log folder Android does not have, and the logs stay on the phone).
# arm64 and 32-bit arm phones (minSdk 28 still has some), x86_64 for the emulator. Java package dev.taskdesk.mesh:
# the app calls dev.taskdesk.mesh.mobile.Mobile.start / stop.
(cd "$ROOT/mesh" && gomobile bind -target=android/arm64,android/arm,android/amd64 -androidapi 28 \
  -javapkg dev.taskdesk.mesh -tags ts_omit_logtail -trimpath -ldflags='-s -w' -o "$OUT/taskdesk-net.aar" ./mobile)
rm -f "$OUT/taskdesk-net-sources.jar"
echo "$STAMP" > "$OUT/.stamp"
echo "taskdesk-net.aar built with Go $GO_VERSION."
