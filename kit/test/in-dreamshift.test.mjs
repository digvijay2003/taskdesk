// The kit inside a Dreamshift checkout never updates itself: Dreamshift's own update brings it.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.TASKDESK_KIT_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ck-in-td-'))

test('the kit knows it is part of Dreamshift and leaves the update to it', async () => {
  const { update, DREAMSHIFT_UPDATE } = await import('../lib/update.mjs')
  const lines = []
  const log = console.log
  console.log = m => lines.push(m)
  try {
    assert.equal(update({ background: false }).status, 'dreamshift')
    assert.equal(update({ background: true }).status, 'dreamshift')
  } finally {
    console.log = log
  }
  assert.deepEqual(lines, [DREAMSHIFT_UPDATE])
})

test('doctor and status name Dreamshift as the update path, not the checkout\'s branch', async () => {
  const { versionLines, DREAMSHIFT_UPDATE } = await import('../lib/update.mjs')
  const [version, updates] = versionLines()
  assert.match(version, /^part of Dreamshift/)
  assert.equal(updates, DREAMSHIFT_UPDATE)
})
