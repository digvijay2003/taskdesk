#!/usr/bin/env bash
# Installs one pinned Headscale (the coordination server of the Dreamshift network, docs/mesh.md) root-owned to
# /usr/local/bin/headscale, checked against its SHA-256. scripts/server/mesh.sh runs it; run it alone to update:
#
#   sudo ./scripts/install-headscale.sh
#
# A new version: change VERSION and the sums below (from the release's checksums.txt, at least 3 days old).
set -euo pipefail
VERSION=0.29.8
declare -A SUMS=(
  [amd64]=4f55dc066924bdc234a4b300c7330df4fbd89d42ba180176b6335d4a3c19759b
  [arm64]=0b02e6f23e0fc3cbe679f9fd3abf9933f6c579e1cb7fca94e2d921d15948b755
)
DEST=/usr/local/bin/headscale
[ "$(id -u)" = 0 ] || { echo "Run it as root: sudo $0" >&2; exit 1; }
case "$(uname -m)" in
  x86_64) ARCH=amd64 ;;
  aarch64 | arm64) ARCH=arm64 ;;
  *) echo "headscale: no build for $(uname -m)" >&2; exit 1 ;;
esac
want="${SUMS[$ARCH]}"
if [ -x "$DEST" ] && [ "$(sha256sum "$DEST" | cut -d' ' -f1)" = "$want" ]; then
  echo "  ✓ headscale $VERSION already installed"
  exit 0
fi
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 -o "$tmp/headscale" "https://github.com/juanfont/headscale/releases/download/v$VERSION/headscale_${VERSION}_linux_${ARCH}"
echo "$want  $tmp/headscale" | sha256sum -c --quiet - || { echo "headscale: checksum mismatch, not installed" >&2; exit 1; }
install -m 0755 -o root -g root "$tmp/headscale" "$DEST"
echo "  ✓ headscale $VERSION installed to $DEST"
