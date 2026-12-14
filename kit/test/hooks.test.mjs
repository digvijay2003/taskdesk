// Kit hooks (lib/hooks.mjs): setup with no active profile must keep the hooks a person has.
// HOME is a temp folder, nothing real is touched. Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckhooks-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit')
const { applyHooks, setupHooks, installed, cuaBackgroundMatcher } = await import('../lib/hooks.mjs')
const settingsFile = path.join(root, '.claude', 'settings.json')
const handMade = { type: 'command', command: 'echo mine' }

function reset() {
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true })
  fs.writeFileSync(settingsFile, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [handMade] }] } }))
}

test('no active profile: setup keeps the hooks set by hand', () => {
  reset()
  applyHooks(['no-ai-attribution', 'pinned-installs'])
  const lines = setupHooks([])
  assert.ok(installed('no-ai-attribution'))
  assert.ok(installed('pinned-installs'))
  assert.match(lines[0], /hooks unchanged.*no-ai-attribution, pinned-installs/)
  assert.ok(setupHooks(undefined).length)
  assert.ok(installed('pinned-installs'))
})

test('an active profile still decides: hooks it does not list go, hand-made ones stay', () => {
  reset()
  applyHooks(['no-ai-attribution', 'status-reminder'])
  setupHooks(['team'])
  assert.ok(installed('pinned-installs'))
  assert.ok(installed('status-reminder'))
  const s = JSON.parse(fs.readFileSync(settingsFile, 'utf8'))
  assert.ok(s.hooks.PreToolUse.some(g => g.hooks.some(h => h.command === 'echo mine')))
  setupHooks(['no-hooks-profile'])
  assert.ok(!installed('no-ai-attribution'))
})

test('cua-background looks at Bash and chrome-devtools only on a Mac', () => {
  assert.equal(cuaBackgroundMatcher('darwin'), 'mcp__cua.*|mcp__chrome-devtools__.*|Bash')
  for (const p of ['linux', 'win32']) assert.equal(cuaBackgroundMatcher(p), 'mcp__cua.*')
})
