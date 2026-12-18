#!/usr/bin/env bash
# Claude Code for every person of a shared server: the native binary that Dreamshift's own lockfile pins
# (@anthropic-ai/claude-agent-sdk-linux-<arch>, a dependency of the Agent SDK; pnpm's minimumReleaseAge applies,
# CLAUDE.md "Supply chain"), copied root-owned to /usr/local/lib/taskdesk-claude/<hash> with /usr/local/bin/claude as a
# link to it, like scripts/install-codex.sh. Every person runs that one version as themselves through the run-as
# wrapper (deploy/taskdesk-as, mode claude: a person's own ~/.local/bin/claude still wins, so people added before keep
# theirs), and Claude Code's own updater cannot replace it. Each person's sign-in stays their own ~/.claude.
# A new person needs no install of their own (scripts/add-person.sh installs no engine).
# Run as root after `pnpm install` in the app folder; install-server.sh calls it. Safe to run again (a no-op when the
# same binary is there).
#   scripts/install-claude.sh [APP]   (default: the folder this script is in, one up)
set -euo pipefail
APP=${1:-"$(cd "$(dirname "$0")/.." && pwd)"}
DEST=${CLAUDE_DEST:-/usr/local/bin/claude}
case "$(uname -m)" in x86_64|amd64) ARCH=x64 ;; aarch64|arm64) ARCH=arm64 ;; *) echo "No Claude Code for $(uname -m)" >&2; exit 1 ;; esac
# glibc, not musl (the -musl packages are for Alpine).
src=$(find "$APP/node_modules/.pnpm" -maxdepth 5 -type f -path "*/@anthropic-ai+claude-agent-sdk-linux-$ARCH@*/node_modules/@anthropic-ai/claude-agent-sdk-linux-$ARCH/claude" 2>/dev/null | sort -V | tail -1)
if [ -z "$src" ] || [ ! -x "$src" ]; then echo "Claude Code is not in $APP/node_modules (pnpm install first)." >&2; exit 1; fi
# One file; a folder per content hash, so the link moves to a new version in one step (no moment without it) and a
# turn that started on the old one keeps its open file.
ROOTLIB=${CLAUDE_LIB:-/usr/local/lib/taskdesk-claude}
hash=$(sha256sum "$src" | cut -c1-16)
LIB=$ROOTLIB/$hash
if [ -x "$LIB/claude" ] && [ "$(readlink "$DEST" 2>/dev/null)" = "$LIB/claude" ] && [ "$(stat -c %U "$LIB/claude")" = root ]; then
  echo "Claude Code $("$DEST" --version 2>/dev/null | head -1)"
  exit 0
fi
install -d -m 0755 -o root -g root "$ROOTLIB"
rm -rf "$LIB.new"
install -d -m 0755 -o root -g root "$LIB.new"
install -m 0755 -o root -g root "$src" "$LIB.new/claude"
rm -rf "$LIB"
mv "$LIB.new" "$LIB"
ln -sfn "$LIB/claude" "$DEST.new"
mv -Tf "$DEST.new" "$DEST"
for d in "$ROOTLIB"/*; do [ "$d" = "$LIB" ] || rm -rf "$d"; done
echo "Claude Code $("$DEST" --version 2>/dev/null | head -1) installed"
