// A JSON file people edit by hand that does not parse is never written over (#4432, #4495). HOME is a temp folder.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jsonwrite-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit')
const { setup } = await import('../lib/setup.mjs')
const { applyUsage } = await import('../lib/usage.mjs')

test('a settings.json or config.json that does not parse throws and stays byte for byte the same', async () => {
  const broken = '{\n  "env": { "MY_KEY": "k-123" },\n}\n'
  const settings = path.join(root, '.claude', 'settings.json')
  const config = path.join(root, 'kit', 'config.json')
  for (const f of [settings, config]) fs.mkdirSync(path.dirname(f), { recursive: true })
  fs.writeFileSync(settings, broken)
  assert.throws(() => applyUsage(true), err => err.code === 'BAD_JSON' && /^~\/\.claude\/settings\.json is not valid JSON \(line \d+ column \d+\).*dreamshift setup$/.test(err.message) && !err.message.includes('k-123'))
  assert.equal(fs.readFileSync(settings, 'utf8'), broken)
  fs.writeFileSync(config, broken)
  await assert.rejects(setup(), { code: 'BAD_JSON' })
  assert.equal(fs.readFileSync(config, 'utf8'), broken)
})
