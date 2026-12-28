#!/usr/bin/env bash
# Installs the pinned Trivy for Server Security's scan (scripts/server/scan.sh) to /usr/local/lib/taskdesk-security/.
# Run as root by install-server.sh; safe to run again (does nothing when the pinned version is there).
#
# Pinned on purpose: the scanner runs as root and is itself a target (Trivy's own releases were hijacked in 2026), so
# it never follows "latest". A new version goes in only by changing VERSION and the two checksums below (from the
# release's trivy_<version>_checksums.txt), once the release is out for 7 days (docs/server-security.md, "Updates").
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source-path=SCRIPTDIR source=lib.sh
. "$HERE/lib.sh"
need_root

VERSION=0.77.0
SHA_AMD64=c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6
SHA_ARM64=fd74c0251b136a68532f1cdbe38c3a52c2da1b4f11b0b81f643babfbc36ca595
DIR="${TASKDESK_TRIVY_DIR:-/usr/local/lib/taskdesk-security}"

case "$(uname -m)" in
  x86_64) asset="trivy_${VERSION}_Linux-64bit.tar.gz"; sha="$SHA_AMD64" ;;
  aarch64 | arm64) asset="trivy_${VERSION}_Linux-ARM64.tar.gz"; sha="$SHA_ARM64" ;;
  *) die "no Trivy build for $(uname -m): Server Security's scan is not available here" ;;
esac

if [ -x "$DIR/trivy" ] && [ "$("$DIR/trivy" --version 2>/dev/null | sed -n 's/^Version: //p' | head -1)" = "$VERSION" ]; then
  ok "Trivy $VERSION"
  exit 0
fi
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 --max-time 300 -o "$tmp/$asset" "https://github.com/aquasecurity/trivy/releases/download/v${VERSION}/${asset}" \
  || die "could not download Trivy $VERSION"
echo "$sha  $tmp/$asset" | sha256sum -c --quiet - || die "Trivy $VERSION: the download does not match the pinned checksum; not installed"
tar -xzf "$tmp/$asset" -C "$tmp" trivy
install -d -m 0755 "$DIR"
install -m 0755 -o root -g root "$tmp/trivy" "$DIR/trivy.new"
mv "$DIR/trivy.new" "$DIR/trivy"
ok "Trivy $VERSION installed to $DIR"
