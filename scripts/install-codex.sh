#!/usr/bin/env bash
# The Codex CLI for the OpenAI Codex engine on a shared server: the binary that Dreamshift's own lockfile pins
# (@openai/codex, a dependency of @openai/codex-sdk; pnpm's minimumReleaseAge applies, CLAUDE.md "Supply chain"),
# copied root-owned to /usr/local/bin/codex, so every person runs the same version as themselves through the run-as
# wrapper (deploy/taskdesk-as, mode codex) and Codex's own updater cannot replace it. Each person's ChatGPT sign-in
# stays their own ~/.codex. Run as root after `pnpm install` in the app folder; install-server.sh calls it.
# Safe to run again (a no-op when the same binary is there).
#   scripts/install-codex.sh [APP]   (default: the folder this script is in, one up)
set -euo pipefail
APP=${1:-"$(cd "$(dirname "$0")/.." && pwd)"}
DEST=${CODEX_DEST:-/usr/local/bin/codex}
case "$(uname -m)" in x86_64|amd64) TRIPLE=x86_64-unknown-linux-musl ;; aarch64|arm64) TRIPLE=aarch64-unknown-linux-musl ;; *) echo "No Codex CLI for $(uname -m)" >&2; exit 1 ;; esac
vendor=$(find "$APP/node_modules/.pnpm" -maxdepth 7 -type d -path "*/@openai+codex@*/node_modules/@openai/codex/vendor/$TRIPLE" 2>/dev/null | sort -V | tail -1)
[ -n "$vendor" ] && [ -x "$vendor/bin/codex" ] || { echo "The Codex CLI is not in $APP/node_modules (pnpm install first)." >&2; exit 1; }
# The binary needs its helpers next to it (vendor/<triple>/bin, codex-resources): the whole folder goes, root-owned,
# into a folder per content hash; /usr/local/bin/codex is a link that moves to it in one step (no moment without it).
ROOTLIB=${CODEX_LIB:-/usr/local/lib/taskdesk-codex}
hash=$(cd "$vendor" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -c1-16)
LIB=$ROOTLIB/$hash
if [ -x "$LIB/bin/codex" ] && [ "$(readlink "$DEST" 2>/dev/null)" = "$LIB/bin/codex" ] && [ "$(stat -c %U "$LIB/bin/codex")" = root ]; then
  echo "Codex CLI $("$DEST" --version 2>/dev/null | head -1)"
  exit 0
fi
install -d -m 0755 -o root -g root "$ROOTLIB"
rm -rf "$LIB.new"
cp -a "$vendor" "$LIB.new"
chown -R root:root "$LIB.new"
chmod -R go-w,a+rX "$LIB.new"
rm -rf "$LIB"
mv "$LIB.new" "$LIB"
ln -sfn "$LIB/bin/codex" "$DEST.new"
mv -Tf "$DEST.new" "$DEST"
# Older versions: gone once the link points here (a turn that started on one keeps its open files).
for d in "$ROOTLIB"/*; do [ "$d" = "$LIB" ] || rm -rf "$d"; done
echo "Codex CLI $("$DEST" --version 2>/dev/null | head -1) installed"
