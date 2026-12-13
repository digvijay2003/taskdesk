// Regression for #1364: setup-token installs put their invite link on the setup page,
// while interactive installs print an invite link. The final hint must name the right one.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const source = readFileSync(new URL('./server/mesh-first.sh', import.meta.url), 'utf8')
const start = source.lastIndexOf('if [ -s "$ETC/claim" ]; then')
assert.ok(start > 0, 'find the final join-code branch')
const joinTail = source.slice(start)

function runJoinHint(withClaim) {
  const dir = mkdtempSync(join(tmpdir(), 'taskdesk-1364-'))
  try {
    writeFileSync(join(dir, 'mesh.sh'), '#!/bin/sh\nif [ "${3:-}" = "--raw" ]; then printf "test-code"; else printf "INVITE LINK\\n"; fi\n', { mode: 0o755 })
    if (withClaim) writeFileSync(join(dir, 'claim'), 'test-token\n')
    const script = [
      'set -euo pipefail',
      'ETC="$1"; HERE="$1"; ROOT="$1"; OWNER_ID=test; SSH_NOTE="keys only"; SR_STEP=""',
      'metadata_guard() { :; }',
      'setup_step() { :; }',
      'setup_report() { cat >/dev/null; }',
      'install_copy() { :; }',
      'systemd_up() { return 1; }',
      joinTail,
    ].join('\n')
    const result = spawnSync('bash', ['-c', script, 'test-join-hint', dir], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('setup-token install refers to code on setup page, not nonexistent link above', () => {
  const output = runJoinHint(true)
  assert.match(output, /The invite link on your setup page is for a computer:/)
  assert.doesNotMatch(output, /The invite link above/)
})

test('interactive install keeps link-above message', () => {
  const output = runJoinHint(false)
  assert.match(output, /INVITE LINK/)
  assert.match(output, /The invite link above is for a computer:/)
})
