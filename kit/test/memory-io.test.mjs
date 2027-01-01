// The file side of `taskdesk memory sync` (lib/memory-io.mjs): what it writes stays as private as the store keeps it
// (lib/memstore.mjs: the folder 0o700, every note 0o600), also on a server where other people have an account.
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const { writeMemory } = await import('../lib/memory-io.mjs')

test('a sync writes its folder 0o700 and a note it brings 0o600', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckmemio-')))
  try {
    const dir = path.join(root, 'memory')
    const file = { name: 'a-note.md', content: Buffer.from('# body\n').toString('base64'), mtimeMs: Date.now(), expect: null }
    writeMemory(dir, { files: [file], backup: path.join(root, 'backups', 'run1') })
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700)
    assert.equal(fs.statSync(path.join(dir, 'a-note.md')).mode & 0o777, 0o600)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
