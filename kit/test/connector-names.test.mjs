// A connector's name goes into the headersHelper command line that Claude Code runs in a shell (lib/connectors.mjs):
// a name with shell characters is refused, and one already saved never runs as a command of its own.
// Claude Code's own `mcp add-json` refuses such names today; the kit should not lean on that.
// HOME / TASKDESK_KIT_HOME are temp folders, keys in a file, a stand-in `claude` on the PATH.
// Run: node --test test/connector-names.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cknames-')))
// A stand-in `claude` that keeps `mcp add-json` / `mcp remove` in ~/.claude.json and checks no name.
const bin = path.join(root, 'fakebin')
fs.mkdirSync(bin)
fs.writeFileSync(
  path.join(bin, 'claude'),
  `#!${process.execPath}
const fs = require('fs'), f = process.env.HOME + '/.claude.json', a = process.argv.slice(2)
const j = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}
j.mcpServers ??= {}
if (a[1] === 'add-json') j.mcpServers[a[2]] = JSON.parse(a[3])
if (a[1] === 'remove') delete j.mcpServers[a[2]]
fs.writeFileSync(f, JSON.stringify(j))
`,
  { mode: 0o755 },
)
process.env.PATH = `${bin}:${process.env.PATH}`
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const { addConnector, loadConnectors, register, renameConnector, saveConnectors } = await import('../lib/connectors.mjs')

const linear = { source: 'recipe', recipe: 'linear', type: 'http', url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer ${LINEAR_API_KEY}' } }

test('--name with shell characters, capitals or an underscore is refused', async () => {
  saveConnectors({})
  for (const bad of ['x;touch pwned', 'x$(id)', 'Work', 'work_mail', '-x', ''])
    await assert.rejects(addConnector('linear', { name: bad, noPrompt: true, quiet: true }), /--name .*lower-case letters, digits and dashes/)
  assert.deepEqual(loadConnectors(), {})
})

test('a rename to a name with shell characters is refused', () => {
  saveConnectors({ linear })
  assert.throws(() => renameConnector('linear', 'x;id'), /lower-case letters, digits and dashes/)
  assert.deepEqual(Object.keys(loadConnectors()), ['linear'])
})

test('a plain name stays unquoted in the helper, and a saved odd name is quoted so it never runs', () => {
  register('linear', linear)
  const odd = `x;touch '${path.join(root, 'pwned')}'`
  register(odd, linear)
  const reg = JSON.parse(fs.readFileSync(path.join(root, '.claude.json'), 'utf8')).mcpServers
  assert.match(reg.linear.headersHelper, /dreamshift' headers linear$/)
  // Run what Claude Code would run: the name reaches `taskdesk headers` as one argument, and nothing else runs.
  spawnSync('/bin/sh', ['-c', reg[odd].headersHelper], { env: process.env, encoding: 'utf8' })
  assert.equal(fs.existsSync(path.join(root, 'pwned')), false)
})
