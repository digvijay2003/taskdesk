// The connector gateway (lib/gateway.mjs) passes a client's notifications/cancelled on to a local connector's shared
// process, only for that client's own request: the request ids of two chats are the same numbers.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { until } from '../../server/testuntil.ts'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckgw-cancel-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const { serve } = await import('../lib/gateway.mjs')

// Logs each call with the id it came under, and each cancellation. `slow` answers only after `finish`.
const fake = path.join(root, 'slow-mcp.mjs')
const logFile = path.join(root, 'log')
fs.writeFileSync(logFile, '')
fs.writeFileSync(
  fake,
  `import fs from 'node:fs'
import readline from 'node:readline'
const note = s => fs.appendFileSync(${JSON.stringify(logFile)}, s + '\\n')
const out = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n')
const slow = []
readline.createInterface({ input: process.stdin }).on('line', l => {
  const m = JSON.parse(l)
  if (m.method === 'notifications/cancelled') return note('cancelled ' + m.params.requestId)
  if (m.id === undefined) return
  if (m.method === 'initialize') return out(m.id, { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'slow', version: '1' } })
  const { name, arguments: a } = m.params
  note(name + ' ' + a.who + ' ' + m.id)
  const done = () => out(m.id, { content: [{ type: 'text', text: 'done ' + a.who }] })
  if (name === 'slow') return slow.push(done)
  slow.forEach(f => f())
  done()
})
`,
)

test("a client's cancel reaches the connector for its own request; another chat's with the same id goes on", async () => {
  const token = 'gw-test-token-0123456789'
  fs.writeFileSync(path.join(root, 'connectors.json'), JSON.stringify({ connectors: { loc: { type: 'stdio', command: 'x' } } }))
  fs.writeFileSync(path.join(root, 'secrets.json'), JSON.stringify({ taskdesk: { TASKDESK_KIT_GATEWAY_TOKEN: token } }))
  const g = serve({ hosts: ['127.0.0.1'], port: 0, single: { name: 'alice', dir: root }, runCommand: () => [process.execPath, fake], log: () => {} })
  await until('the gateway listens', () => g.servers[0].listening)
  const send = (session, m) =>
    fetch(`http://127.0.0.1:${g.servers[0].address().port}/u/alice/mcp/loc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(session ? { 'mcp-session-id': session } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', ...m }),
    })
  const open = async () => (await send(null, { id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'c', version: '1' } } })).headers.get('mcp-session-id')
  const call = async (session, id, name, who) => (await send(session, { id, method: 'tools/call', params: { name, arguments: { who } } })).json()
  const log = () => fs.readFileSync(logFile, 'utf8').split('\n')
  const idOf = who => log().find(l => l.startsWith(`slow ${who} `))?.split(' ')[2]
  const cancelled = () => log().filter(l => l.startsWith('cancelled '))
  try {
    const [a, b] = [await open(), await open()]
    const stopped = call(a, 7, 'slow', 'a')
    const goesOn = call(b, 7, 'slow', 'b')
    await until('both calls run', () => idOf('a') && idOf('b'))
    await send(a, { method: 'notifications/cancelled', params: { requestId: 7 } })
    await call(b, 8, 'finish', 'b') // the process has read everything sent before this
    assert.deepEqual(cancelled(), [`cancelled ${idOf('a')}`])
    assert.match((await stopped).error.message, /cancelled/)
    assert.equal((await goesOn).result.content[0].text, 'done b')
  } finally {
    await g.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
