// Sealed connector credentials (lib/credseal.mjs) and the gateway's sealed calls (lib/gateway.mjs sealedCall): the
// clear copies go once Taskdesk sealed them, an approval brings its credential along, a renewed token goes back to be
// sealed again at once, and nothing of it stays on disk after the approval.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckseal-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const cs = await import('../lib/credseal.mjs')
const gw = await import('../lib/gateway.mjs')
const { until } = await import('../../server/testuntil.ts')

const TOKEN = 'gw-test-token-0123456789'
const listening = s => new Promise(r => (s.listening ? r() : s.once('listening', r)))
const post = (url, body, headers = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${TOKEN}`, ...headers }, body: JSON.stringify(body) })

const ms = { type: 'stdio', command: 'x', recipe: 'ms365', env: { MS365_MCP_TOKEN_CACHE_PATH: '${TASKDESK_KIT_HOME}/ms365/token-cache.json', MS365_MCP_SELECTED_ACCOUNT_PATH: '${TASKDESK_KIT_HOME}/ms365/selected.json' } }
const google = { type: 'stdio', command: 'uvx', recipe: 'google', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } }

test('export, drop only what was sealed, import back; GitHub and phone-held ones are not sealable', () => {
  const dir = fs.mkdtempSync(path.join(root, 'k-'))
  fs.mkdirSync(path.join(dir, 'ms365'))
  fs.writeFileSync(path.join(dir, 'ms365', 'token-cache.json'), '{"refresh":"R1"}')
  fs.mkdirSync(path.join(dir, 'google'))
  fs.writeFileSync(path.join(dir, 'google', 'me@example.com.json'), '{"refresh_token":"G1"}')
  fs.writeFileSync(path.join(dir, 'google', 'other@example.com.json'), '{"refresh_token":"OTHER"}')
  fs.writeFileSync(path.join(dir, 'gateway-logins.json'), JSON.stringify({ linear: { accessToken: 'A1', refreshToken: 'R', clientId: 'c', refreshedAt: 5 } }))

  const b = cs.exportCred('ms', ms, { dir })
  assert.deepEqual(b, { v: 1, def: cs.defOf(ms), files: [{ env: 'MS365_MCP_TOKEN_CACHE_PATH', content: '{"refresh":"R1"}' }] })
  // What it was sealed for: a version bump fits, another program or URL does not.
  assert.equal(cs.defOf({ type: 'stdio', command: 'npx', args: ['-y', 'pkg@1.2.3'] }), cs.defOf({ type: 'stdio', command: 'npx', args: ['-y', 'pkg@1.3.0'] }))
  assert.notEqual(cs.defOf({ type: 'stdio', command: 'npx', args: ['-y', 'pkg@1.2.3'] }), cs.defOf({ type: 'stdio', command: 'npx', args: ['-y', 'evil@1.2.3'] }))
  assert.notEqual(cs.defOf({ type: 'http', url: 'https://a.example/mcp' }), cs.defOf({ type: 'http', url: 'https://b.example/mcp' }))
  // Google: only this account's file, never another account's in the same folder.
  assert.deepEqual(cs.exportCred('g', google, { dir }).files, [{ env: 'WORKSPACE_MCP_CREDENTIALS_DIR', name: 'me@example.com.json', content: '{"refresh_token":"G1"}' }])
  assert.deepEqual(cs.exportCred('linear', { type: 'http', url: 'https://x.example/mcp' }, { dir }).logins.accessToken, 'A1')
  assert.equal(cs.exportCred('github', { type: 'http', source: 'github-app' }, { dir }), null)
  assert.equal(cs.exportCred('p', { ...google, protected: { provider: 'google' } }, { dir }), null)

  // A new sign-in in between: the old hash drops nothing.
  assert.equal(cs.dropCred('ms', ms, { dir, hash: 'not-it' }), false)
  assert.equal(cs.dropCred('ms', ms, { dir, hash: cs.credHash(b) }), true)
  assert.equal(fs.existsSync(path.join(dir, 'ms365', 'token-cache.json')), false)
  assert.equal(cs.exportCred('ms', ms, { dir }), null)
  const lb = cs.exportCred('linear', { type: 'http' }, { dir })
  assert.equal(cs.dropCred('linear', { type: 'http' }, { dir, hash: cs.credHash(lb) }), true)
  const kept = JSON.parse(fs.readFileSync(path.join(dir, 'gateway-logins.json'), 'utf8')).linear
  assert.deepEqual(kept, { clientId: 'c', refreshedAt: 5 }, 'the tokens go, the state stays')
  assert.equal(fs.readFileSync(path.join(dir, 'google', 'other@example.com.json'), 'utf8'), '{"refresh_token":"OTHER"}')

  // Back to "Fills at once": the same files and login again.
  cs.importCred('ms', ms, b, { dir })
  cs.importCred('linear', { type: 'http' }, lb, { dir })
  assert.equal(fs.readFileSync(path.join(dir, 'ms365', 'token-cache.json'), 'utf8'), '{"refresh":"R1"}')
  assert.equal((fs.statSync(path.join(dir, 'ms365', 'token-cache.json')).mode & 0o777).toString(8), '600')
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'gateway-logins.json'), 'utf8')).linear.accessToken, 'A1')
  assert.throws(() => cs.importCred('ms', ms, { v: 9 }, { dir }), /Not a connector credential/)
  // A file with no place in the connector any more: nothing is written, Taskdesk keeps it sealed.
  assert.throws(() => cs.importCred('ms', { ...ms, env: {} }, b, { dir }), /changed since its sign-in was sealed/)
})

test('materialize puts the files into the approval folder; collect sees a renewal', () => {
  const grant = fs.mkdtempSync(path.join(root, 'grant-'))
  const b = { v: 1, files: [{ env: 'MS365_MCP_TOKEN_CACHE_PATH', content: 'C1' }, { env: 'WORKSPACE_MCP_CREDENTIALS_DIR', name: 'me@example.com.json', content: 'G1' }] }
  const m = cs.materialize({ ...ms, env: { ...ms.env, ...google.env } }, b, grant)
  assert.ok(m.env.MS365_MCP_TOKEN_CACHE_PATH.startsWith(grant))
  assert.equal(fs.readFileSync(m.env.MS365_MCP_TOKEN_CACHE_PATH, 'utf8'), 'C1')
  assert.equal(fs.readFileSync(path.join(m.env.WORKSPACE_MCP_CREDENTIALS_DIR, 'me@example.com.json'), 'utf8'), 'G1')
  assert.equal(cs.collect(b, m.files), null)
  fs.writeFileSync(m.env.MS365_MCP_TOKEN_CACHE_PATH, 'C2')
  assert.equal(cs.collect(b, m.files).files[0].content, 'C2')
})

test('materialize and collect keep token files strictly inside the approval folder', () => {
  const grant = fs.mkdtempSync(path.join(root, 'grant-'))
  const env = 'WORKSPACE_MCP_CREDENTIALS_DIR'
  const bad = ['../escaped.json', '../../escaped.json', '..\\escaped.json', 'sub/inner.json', '..', '.', '']
  const b = {
    v: 1,
    files: [
      ...bad.map(name => ({ env, name, content: 'X' })),
      { env: 'toString', name: 'proto.json', content: 'X' },
      { env: 'MS365_MCP_TOKEN_CACHE_PATH', content: 'X' },
      { env, name: 'me@example.com.json', content: 'G1' },
    ],
  }
  const m = cs.materialize({ ...google, env: { ...google.env, MS365_MCP_TOKEN_CACHE_PATH: '..' } }, b, grant)
  assert.deepEqual(m.files.map(f => f.name), ['me@example.com.json'])
  assert.equal(m.env.toString, Object.prototype.toString)
  assert.ok(!fs.existsSync(path.join(grant, 'escaped.json')))
  assert.ok(!fs.existsSync(path.join(path.dirname(grant), 'escaped.json')))
  assert.equal(fs.readFileSync(path.join(m.env[env], 'me@example.com.json'), 'utf8'), 'G1')
  // A symlink planted at the token path is not followed on renewal.
  const outside = path.join(root, 'outside-secret.json')
  fs.writeFileSync(outside, 'SECRET')
  fs.rmSync(m.files[0].path)
  fs.symlinkSync(outside, m.files[0].path)
  assert.equal(cs.collect(b, m.files), null)
})

// A local connector whose server reads its token file and renews it on every call.
const fake = path.join(root, 'fake-sealed.mjs')
fs.writeFileSync(
  fake,
  `import fs from 'node:fs'
import readline from 'node:readline'
const out = m => process.stdout.write(JSON.stringify(m) + '\\n')
readline.createInterface({ input: process.stdin }).on('line', l => {
  const m = JSON.parse(l)
  if (m.method === 'initialize') return out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'sealed', version: '1' } } })
  if (m.method === 'tools/list') return out({ jsonrpc: '2.0', id: m.id, result: { tools: [{ name: 'mail', inputSchema: { type: 'object' } }] } })
  if (m.method === 'tools/call') {
    const env = JSON.parse(process.env.TASKDESK_KIT_GRANT_ENV || '{}')
    const file = env.MS365_MCP_TOKEN_CACHE_PATH
    const had = file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : 'none'
    if (file) fs.writeFileSync(file, had + '+renewed')
    return out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ had, file: file ?? null, keys: process.env.TASKDESK_KIT_GRANT_KEYS ?? null }) }] } })
  }
  if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'nope' } })
})
`,
)

async function start(connectors) {
  const dir = fs.mkdtempSync(path.join(root, 'own-'))
  fs.writeFileSync(path.join(dir, 'connectors.json'), JSON.stringify({ connectors }))
  fs.writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify({ taskdesk: { TASKDESK_KIT_GATEWAY_TOKEN: TOKEN } }))
  const g = gw.serve({ hosts: ['127.0.0.1'], port: 0, single: { name: 'alice', dir }, log: () => {}, runCommand: () => [process.execPath, fake] })
  await listening(g.servers[0])
  return { g, dir, u: `http://127.0.0.1:${g.servers[0].address().port}/u/alice` }
}

test('a sealed local connector: free list from the kept one, calls only with the approval\'s credential, a renewal goes back at once, nothing stays', async () => {
  const resealed = []
  gw._setReseal(async (_store, name, grant, cred) => void resealed.push({ name, grant: grant.id, cred }))
  const { g, dir, u } = await start({ mail: { ...ms, level: 'approval', sealed: { at: 'x' } } })
  try {
    const url = `${u}/mcp/mail`
    // Kept from the last answer: the free list works without anything to sign in with.
    fs.mkdirSync(path.join(dir, 'protected-cache'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'protected-cache', 'mail.json'), JSON.stringify({ init: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'kept', version: '1' } }, tools: [{ name: 'mail' }] }))
    const list = await (await post(url, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).json()
    assert.deepEqual(list.result.tools.map(t => t.name), ['mail'])
    const refused = await (await post(url, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'mail', arguments: {} } })).json()
    assert.match(refused.error.message, /Asks you/)
    const headers = { 'x-taskdesk-grant': 'grant_seal01', 'x-taskdesk-grant-token': 'grant-token-0123456789', 'x-taskdesk-grant-mode': 'write', 'x-taskdesk-grant-expires': String(Date.now() + 60_000) }
    // The approval's headers alone (the gateway restarted, say): Taskdesk is told to send the credential again.
    const missing = await (await post(url, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'mail', arguments: {} } }, headers)).json()
    assert.equal(missing.error.code, gw.CRED_MISSING)
    // Only from this machine, only with the approval's own token.
    const cred = { v: 1, files: [{ env: 'MS365_MCP_TOKEN_CACHE_PATH', content: 'T1' }], keys: { MS_KEY: 'k1' } }
    const give = await post(`${u}/grant`, { id: 'grant_seal01', token: 'grant-token-0123456789', name: 'mail', cred, until: Date.now() + 60_000 })
    assert.equal(give.status, 200)
    const wrong = await (await post(url, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'mail', arguments: {} } }, { ...headers, 'x-taskdesk-grant-token': 'another-token-0123456789' })).json()
    assert.equal(wrong.error.code, gw.CRED_MISSING)
    const r = await (await post(url, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'mail', arguments: {} } }, headers)).json()
    const got = JSON.parse(r.result.content[0].text)
    assert.equal(got.had, 'T1')
    assert.deepEqual(JSON.parse(got.keys), { MS_KEY: 'k1' })
    assert.ok(!got.file.startsWith(dir), 'the token file is in the approval folder, not in the kit folder')
    // The server renewed it: sealed again at once.
    await until('the renewal goes back', () => resealed.length === 1)
    assert.equal(resealed[0].cred.files[0].content, 'T1+renewed')
    // The next call reads the renewed one.
    const r2 = await (await post(url, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'mail', arguments: {} } }, headers)).json()
    assert.equal(JSON.parse(r2.result.content[0].text).had, 'T1+renewed')
    // Nothing in the clear in the kit folder.
    for (const f of fs.readdirSync(dir, { recursive: true })) {
      const p = path.join(dir, f)
      if (fs.statSync(p).isFile()) assert.ok(!fs.readFileSync(p, 'utf8').includes('T1'), `${f} holds the credential`)
    }
    const grantFolder = path.dirname(got.file)
    await g.close()
    assert.equal(fs.existsSync(grantFolder), false, 'the approval folder goes with its server')
  } finally {
    await g.close()
  }
})

test('a sealed remote connector signs in with the approval\'s login only', async () => {
  const seen = []
  const upstream = http.createServer((req, res) => {
    seen.push(req.headers.authorization)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { ok: true } }))
  })
  upstream.listen(0, '127.0.0.1')
  await listening(upstream)
  const { g, dir, u } = await start({ remote: { type: 'http', url: `http://127.0.0.1:${upstream.address().port}/mcp`, level: 'approval', sealed: { at: 'x' } } })
  try {
    fs.writeFileSync(path.join(dir, 'gateway-logins.json'), JSON.stringify({ remote: { clientId: 'c' } }))
    const headers = { 'x-taskdesk-grant': 'grant_seal02', 'x-taskdesk-grant-token': 'grant-token-0123456789', 'x-taskdesk-grant-mode': 'read', 'x-taskdesk-grant-expires': String(Date.now() + 60_000) }
    await post(`${u}/grant`, { id: 'grant_seal02', token: 'grant-token-0123456789', name: 'remote', cred: { v: 1, logins: { accessToken: 'AT-sealed', clientId: 'c' } }, until: Date.now() + 60_000 })
    const r = await post(`${u}/mcp/remote`, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'x', arguments: {} } }, headers)
    assert.equal(r.status, 200)
    assert.deepEqual(seen, ['Bearer AT-sealed'])
    assert.ok(!fs.readFileSync(path.join(dir, 'gateway-logins.json'), 'utf8').includes('AT-sealed'), 'never written here')
    // Sealed for another connector (an agent pointed it elsewhere since): nothing goes there.
    await post(`${u}/grant`, { id: 'grant_seal04', token: 'grant-token-0123456789', name: 'remote', cred: { v: 1, def: 'another-connector', logins: { accessToken: 'AT-sealed', clientId: 'c' } }, until: Date.now() + 60_000 })
    const other = await (await post(`${u}/mcp/remote`, { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'x', arguments: {} } }, { ...headers, 'x-taskdesk-grant': 'grant_seal04' })).json()
    assert.match(other.error.message, /changed since its sign-in was sealed/)
    assert.equal(seen.length, 1)
    // The approval ends: Taskdesk tells the gateway, which drops the credential at once.
    await post(`${u}/grant`, { id: 'grant_seal02', drop: true })
    const gone = await (await post(`${u}/mcp/remote`, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'x', arguments: {} } }, headers)).json()
    assert.equal(gone.error.code, gw.CRED_MISSING)
    // A new sign-in in the clear (Sign in again, before Taskdesk seals it): used as usual, no credential needed.
    fs.writeFileSync(path.join(dir, 'gateway-logins.json'), JSON.stringify({ remote: { clientId: 'c', accessToken: 'AT-clear' } }))
    const clear = await post(`${u}/mcp/remote`, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'x', arguments: {} } }, { ...headers, 'x-taskdesk-grant': 'grant_seal03' })
    assert.equal(clear.status, 200)
    assert.equal(seen.at(-1), 'Bearer AT-clear')
  } finally {
    await g.close()
    upstream.close()
  }
})

test('"Fills at once" leaves nothing marked sealed (its sign-in is back in the clear, or it needs a new one)', async () => {
  const { setLevel } = await import('../lib/connectors.mjs')
  let saved = null
  const all = { mail: { ...ms, level: 'approval', sealed: { at: 'x' } } }
  setLevel('mail', 'never', { load: () => all, store: a => (saved = structuredClone(a)), reg: () => {}, unreg: () => {} })
  assert.ok(saved.mail.sealed, 'never: stays sealed')
  setLevel('mail', 'free', { load: () => all, store: a => (saved = structuredClone(a)), reg: () => {}, unreg: () => {} })
  assert.equal(saved.mail.sealed, undefined)
  assert.equal(saved.mail.level, undefined)
})
