import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const CLI = fileURLToPath(new URL('../bin/dreamshift', import.meta.url))

test('status add --pr takes 42 and #42, and saves nothing for a link', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-status-pr-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const env = { ...process.env, HOME: home, DREAMSHIFT_KIT_HOME: home }
  const add = (pr) => spawnSync(process.execPath, [CLI, 'status', 'add', 'progress', 'Fix login', '--pr', pr], { env }).status
  assert.deepEqual(['42', '#42', 'https://github.com/example/app/pull/42'].map(add), [0, 0, 1])
  const saved = JSON.parse(fs.readFileSync(path.join(home, 'coordinator', 'STATUS.json'), 'utf8'))
  assert.deepEqual(saved.inProgress.map((it) => it.pr), [42, 42])
})
