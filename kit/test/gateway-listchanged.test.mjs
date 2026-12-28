// The connector gateway (lib/gateway.mjs): a local connector's list_changed reaches every client on the GET stream
// (Streamable HTTP, MCP 2025-06-18), the tool list kept for "Asks you" is renewed, and POST answers stay as they were.
// A remote connector's GET stream is passed through. Real HTTP on 127.0.0.1 and a fake stdio MCP server.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckgw-lc-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const gw = await import('../lib/gateway.mjs')
const { readCache, writeCache } = await import('../lib/protected.mjs')
const { until } = await import('../../server/testuntil.ts')

const TOKEN = 'gw-test-token-0123456789'
const BOB = 'bob-token-abcdefghijklmn'
const listening = s => new Promise(r => (s.listening ? r() : s.once('listening', r)))
async function start(connectors, extra = {}, keys = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'own-'))
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors }))
  fs.writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify({ taskdesk: { TASKDESK_KIT_GATEWAY_TOKEN: TOKEN, ...keys } }))
  const g = gw.serve({ hosts: ['127.0.0.1'], port: 0, single: { name: 'alice', dir }, log: () => {}, ...extra })
  await listening(g.servers[0])
  return { g, u: `http://127.0.0.1:${g.servers[0].address().port}/u/alice`, store: gw.storeAt(dir, 'alice') }
}
const post = (url, body, token = TOKEN, headers = {}) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}`, ...headers }, body: JSON.stringify(body) })
const rpc = async (url, body, headers) => (await post(url, body, TOKEN, headers)).json()

/** A client listening on the connector's GET stream: everything it got so far in `text`. */
async function listen(url, token = TOKEN) {
  const ac = new AbortController()
  const r = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' }, signal: ac.signal })
  const s = { r, text: '', close: () => ac.abort() }
  if (r.ok && r.body)
    (async () => {
      const dec = new TextDecoder()
      try {
        for await (const ch of r.body) s.text += dec.decode(ch, { stream: true })
      } catch {}
    })()
  return s
}
const events = s => s.text.split('\n').filter(l => l.startsWith('data:')).map(l => JSON.parse(l.slice(5)))

// A stdio MCP server whose tool list grows on `grow`: it says so (list_changed), and sends progress and a log message
// that are nobody's business on the stream.
const fake = path.join(root, 'grow-mcp.mjs')
fs.writeFileSync(
  fake,
  `import readline from 'node:readline'
const out = m => process.stdout.write(JSON.stringify(m) + '\\n')
const tools = [{ name: 'grow', inputSchema: { type: 'object' } }]
readline.createInterface({ input: process.stdin }).on('line', l => {
  const m = JSON.parse(l)
  if (m.id === undefined) return
  if (m.method === 'initialize') return out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'grow', version: '1' } } })
  if (m.method === 'tools/list') return out({ jsonrpc: '2.0', id: m.id, result: { tools } })
  if (m.method === 'tools/call') {
    tools.push({ name: 'extra' + tools.length, inputSchema: { type: 'object' } })
    out({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: 'p1', progress: 1 } })
    out({ jsonrpc: '2.0', method: 'notifications/message', params: { level: 'info', data: 'grew' } })
    out({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
    return out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'grew' }] } })
  }
  out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'nope' } })
})
`,
)
const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'c', version: '1' } } }

test("a local connector's list_changed reaches every open GET stream of it; POST answers stay plain JSON", async () => {
  const { g, u } = await start({ loc: { type: 'stdio', command: 'x' }, other: { type: 'stdio', command: 'x' } }, { runCommand: () => [process.execPath, fake] })
  const open = []
  try {
    const url = `${u}/mcp/loc`
    assert.equal((await listen(url, BOB)).r.status, 403, "another key gets no stream of alice's connector")
    const a = await listen(url)
    const b = await listen(url)
    const elsewhere = await listen(`${u}/mcp/other`)
    open.push(a, b, elsewhere)
    assert.equal(a.r.status, 200)
    assert.match(a.r.headers.get('content-type'), /^text\/event-stream/)
    assert.equal((await rpc(url, init)).result.serverInfo.name, 'grow')
    assert.deepEqual((await rpc(url, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).result.tools.map(t => t.name), ['grow'])
    const r = await post(url, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'grow', arguments: {} } })
    assert.match(r.headers.get('content-type'), /^application\/json/, 'a call still answers with one JSON body')
    assert.deepEqual(await r.json(), { jsonrpc: '2.0', id: 3, result: { content: [{ type: 'text', text: 'grew' }] } })
    await until('both streams got list_changed', () => events(a).length && events(b).length)
    for (const s of [a, b]) assert.deepEqual(events(s), [{ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }], 'only list_changed, no progress or log message')
    assert.deepEqual(events(elsewhere), [], "another connector's stream hears nothing")
    assert.deepEqual((await rpc(url, { jsonrpc: '2.0', id: 4, method: 'tools/list' })).result.tools.map(t => t.name), ['grow', 'extra1'])
    // A notification on POST still gets 202 and a client that closed its stream is no longer written to.
    assert.equal((await post(url, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202)
    a.close()
    await rpc(url, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'grow', arguments: {} } })
    await until('the open stream got the second list_changed', () => events(b).length === 2)
  } finally {
    for (const s of open) s.close()
    await g.close()
  }
})

test('"Asks you": list_changed renews the kept tool list from the process that changed, so no client gets the old one', async () => {
  const { g, u, store } = await start({ priv: { type: 'stdio', command: 'x', protected: { provider: 'microsoft', email: 'a@b.example' } } }, { runCommand: () => [process.execPath, fake] })
  try {
    const url = `${u}/mcp/priv`
    await rpc(url, init)
    assert.deepEqual((await rpc(url, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).result.tools.map(t => t.name), ['grow'])
    assert.deepEqual(readCache(store, 'priv').tools.map(t => t.name), ['grow'], 'the list is kept for answers without an approval')
    const grant = { 'x-taskdesk-grant': 'grant_abc123', 'x-taskdesk-grant-token': 'access-token-xyz', 'x-taskdesk-grant-mode': 'write', 'x-taskdesk-grant-expires': String(Date.now() + 60_000) }
    const call = await rpc(url, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'grow', arguments: {} } }, grant)
    assert.equal(call.result.content[0].text, 'grew')
    await until('the kept list is renewed', () => readCache(store, 'priv').tools.length === 2)
    assert.ok(readCache(store, 'priv').init, 'the kept initialize stays')
    // Without an approval the answer comes from the kept list: the new one.
    assert.deepEqual((await rpc(url, { jsonrpc: '2.0', id: 4, method: 'tools/list' })).result.tools.map(t => t.name), ['grow', 'extra1'])
  } finally {
    await g.close()
  }
})

test('renewKept: a process that cannot answer drops the kept list (never the old one); nothing kept, nothing asked', async () => {
  const { g, store } = await start({})
  try {
    let asked = 0
    const failing = { call: async () => (asked++, Promise.reject(new Error('stopped'))) }
    await gw.renewKept(store, 'none', failing)
    assert.equal(asked, 0, 'no list kept: the process is not asked')
    writeCache(store, 'kept', { init: { serverInfo: { name: 'k' } }, tools: [{ name: 'old' }], at: 1 })
    await gw.renewKept(store, 'kept', failing)
    assert.equal(asked, 1)
    assert.deepEqual(readCache(store, 'kept'), { init: { serverInfo: { name: 'k' } } })
    writeCache(store, 'kept', { tools: [{ name: 'old' }], at: 1 })
    await gw.renewKept(store, 'kept', { call: async () => ({ result: { tools: [{ name: 'new' }] } }) })
    assert.deepEqual(readCache(store, 'kept').tools, [{ name: 'new' }])
  } finally {
    await g.close()
  }
})

test("a remote connector's GET stream is passed through with its key filled in", async () => {
  const seen = []
  const remote = http.createServer((req, res) => {
    seen.push({ method: req.method, key: req.headers['x-api-key'], accept: req.headers.accept })
    if (req.method !== 'GET') return res.writeHead(405).end()
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })}\n\n`)
  })
  remote.listen(0, '127.0.0.1')
  await listening(remote)
  const { g, u } = await start({ rem: { type: 'http', url: `http://127.0.0.1:${remote.address().port}/mcp`, headers: { 'x-api-key': '${REM_KEY}' } } }, {}, { REM_KEY: 'rem-secret' })
  let s
  try {
    s = await listen(`${u}/mcp/rem`)
    assert.equal(s.r.status, 200)
    assert.match(s.r.headers.get('content-type'), /^text\/event-stream/)
    await until('the remote notification arrives', () => events(s).length)
    assert.deepEqual(events(s), [{ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }])
    assert.deepEqual(seen, [{ method: 'GET', key: 'rem-secret', accept: 'text/event-stream' }])
  } finally {
    s?.close()
    await g.close()
    remote.closeAllConnections?.()
    await new Promise(r => remote.close(r))
  }
})
