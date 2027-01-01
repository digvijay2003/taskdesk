// The server and people scripts print their own header comment as their help. A fixed line range ("2,24p") went stale
// with every edit of the header: --help then ended mid-sentence or ran on into the code.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import test from 'node:test'

test('harden.sh --help says how to get back in after a lockout', () => {
  const out = execFileSync('bash', [path.join(import.meta.dirname, 'server', 'harden.sh'), '--help'], { encoding: 'utf8' })
  assert.match(out, /If you lock yourself out/)
})
