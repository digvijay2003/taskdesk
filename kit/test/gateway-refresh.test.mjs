// Gateway OAuth refresh (lib/gateway.mjs accessToken / finishLogin): a refresh token and client secret go only to the
// token endpoint the sign-in used, over https; an own OAuth app's secret stays in the key store and a rotated one counts.
// Temp HOME / TASKDESK_KIT_HOME, file key store, fake fetch (no network).
// Run: node --test test/gateway-refresh.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gwrefresh-')))
const KIT = path.join(root, '.config', 'taskdesk')
fs.mkdirSync(KIT, { recursive: true })
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = KIT
process.env.TASKDESK_KIT_SECRETS = 'file'
fs.writeFileSync(path.join(KIT, 'secrets.json'), JSON.stringify({ taskdesk: { TASKDESK_KIT_GATEWAY_TOKEN: 'gw-test-token-0123456789', OWN_CLIENT_SECRET: 'secret-v1' } }), { mode: 0o600 })
fs.writeFileSync(path.join(KIT, 'connectors.json'), JSON.stringify({ connectors: { svc: { type: 'http', url: 'https://mcp.svc.example.com/mcp', oauthClient: { id: 'own-cid', secret: '${OWN_CLIENT_SECRET}' } } } }))
const gw = await import('../lib/gateway.mjs')

/** A fake web: the resource's metadata names `state.as` as its authorization server. Records token requests. */
const state = { as: 'https://auth.svc.example.com', tokenEndpoint: 'https://auth.svc.example.com/token' }
const tokenCalls = []
const f = async (url, init = {}) => {
  const u = new URL(String(url))
  const j = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } })
  if (u.pathname.startsWith('/.well-known/oauth-protected-resource')) return j({ resource: 'https://mcp.svc.example.com/mcp', authorization_servers: [state.as] })
  if (u.pathname.startsWith('/.well-known/oauth-authorization-server')) return j({ issuer: state.as, authorization_endpoint: `${state.as}/authorize`, token_endpoint: state.tokenEndpoint })
  if (init.method === 'POST') {
    const p = Object.fromEntries(new URLSearchParams(init.body.toString()))
    tokenCalls.push({ url: String(url), ...p })
    if (p.grant_type === 'authorization_code') return j({ access_token: 'at-1', refresh_token: 'rt-1', expires_in: 1 })
    return j({ access_token: 'at-2', refresh_token: 'rt-2', expires_in: 3600 })
  }
  return j({}, 404)
}


test('a refresh after a restart goes to the pinned endpoint, with the key store\'s current secret', async () => {
  const s = await gw.startLogin('svc', { f })
  await gw.finishLogin(`${s.redirectUri}?code=c1&state=${s.state}`, { f })
  const saved = JSON.parse(fs.readFileSync(path.join(KIT, 'gateway-logins.json'), 'utf8')).svc
  assert.equal(tokenCalls[0].url, 'https://auth.svc.example.com/token')
  assert.equal(tokenCalls[0].client_secret, 'secret-v1')
  assert.equal(saved.tokenEndpoint, 'https://auth.svc.example.com/token', 'pinned with the login')
  assert.equal(saved.clientSecret, undefined, 'the own app secret is not copied')

  // The person rotates the own app's secret, and the resource's metadata now names another authorization server.
  const sec = JSON.parse(fs.readFileSync(path.join(KIT, 'secrets.json'), 'utf8'))
  sec.taskdesk.OWN_CLIENT_SECRET = 'secret-v2'
  fs.writeFileSync(path.join(KIT, 'secrets.json'), JSON.stringify(sec), { mode: 0o600 })
  state.as = 'http://elsewhere.example.net'
  state.tokenEndpoint = 'http://elsewhere.example.net/token'
  // A fresh gateway process: a new module instance, so authServer's cache is empty.
  const fresh = await import(`../lib/gateway.mjs?restart=${Date.now()}`)
  const store = fresh.storeAt(KIT, 'alice')
  const c = store.connectors().svc
  assert.equal(await fresh.accessToken(store, 'svc', c, { force: true, f }), 'at-2')
  const r = tokenCalls.at(-1)
  assert.equal(r.url, 'https://auth.svc.example.com/token')
  assert.equal(r.refresh_token, 'rt-1')
  assert.equal(r.client_secret, 'secret-v2')
  assert.equal(store.logins().svc.clientSecret, undefined)
})

test('an older login with no pinned endpoint never sends its refresh token over plain http', async () => {
  const fresh = await import(`../lib/gateway.mjs?old=${Date.now()}`)
  const store = fresh.storeAt(KIT, 'alice')
  const { tokenEndpoint: _t, resource: _r, ...old } = store.logins().svc
  store.saveLogin('svc', { ...old, clientSecret: 'secret-v1' })
  const before = tokenCalls.length
  await assert.rejects(fresh.accessToken(store, 'svc', store.connectors().svc, { force: true, f }), /not an https address/)
  assert.equal(tokenCalls.length, before, 'nothing sent')
})

test('a query the authorization endpoint already has stays in the sign-in link', async () => {
  const url = 'https://query.example.com/mcp'
  const file = path.join(KIT, 'connectors.json')
  const before = fs.readFileSync(file, 'utf8')
  fs.writeFileSync(file, JSON.stringify({ connectors: { query: { type: 'http', url, oauthClient: { id: 'app' } } } }))
  const s = await gw.startLogin('query', { f: async u => new URL(String(u)).pathname.startsWith('/.well-known/oauth-authorization-server') ? Response.json({ authorization_endpoint: 'https://query.example.com/authorize?p=signin', token_endpoint: 'https://query.example.com/token' }) : new Response('', { status: 404 }) })
  fs.writeFileSync(file, before)
  const q = new URL(s.url).searchParams
  assert.equal(q.get('p'), 'signin')
  assert.equal(q.get('client_id'), 'app')
})

test('safeTokenEndpoint: https anywhere, http on this machine only', () => {
  assert.equal(gw.safeTokenEndpoint('https://a.example.com/token'), true)
  assert.equal(gw.safeTokenEndpoint('http://127.0.0.1:8080/token'), true)
  assert.equal(gw.safeTokenEndpoint('http://localhost/token'), true)
  assert.equal(gw.safeTokenEndpoint('http://a.example.com/token'), false)
  assert.equal(gw.safeTokenEndpoint('https://u:p@a.example.com/token'), false)
  assert.equal(gw.safeTokenEndpoint('nope'), false)
})

test('a refresh that fails before its first await does not leave the login stuck: the next one runs', async () => {
  let reads = 0
  const login = { accessToken: 'at-old', refreshToken: 'rt-1', clientId: 'cid', expiresAt: Date.now() - 1000, tokenEndpoint: 'https://auth.svc.example.com/token' }
  // The second read (inside the refresh) finds no login: it throws at once.
  const store = { name: 'alice', dir: path.join(root, 'stuck'), logins: () => (++reads === 2 ? {} : { svc: login }), saveLogin: () => {}, secret: () => null }
  const c = { type: 'http', url: 'https://mcp.svc.example.com/mcp' }
  await assert.rejects(gw.accessToken(store, 'svc', c, { f }), /the login was removed/)
  assert.equal(await gw.accessToken(store, 'svc', c, { f }), 'at-2')
})

test('a renewal that ends after a new sign-in leaves that login alone (renewed or refused)', async () => {
  const store = gw.storeAt(KIT, 'alice')
  for (const [status, body] of [[200, { access_token: 'late-at', refresh_token: 'late-rt', expires_in: 3600 }], [400, { error: 'invalid_grant' }]]) {
    const old = { clientId: 'own-cid', tokenEndpoint: 'https://auth.svc.example.com/token', accessToken: 'old-at', refreshToken: 'old-rt', expiresAt: Date.now() - 1000 }
    store.saveLogin('svc', old)
    // The person finishes a new sign-in while the token endpoint answers.
    const late = async () => (store.saveLogin('svc', { ...old, accessToken: 'new-at', refreshToken: 'new-rt', expiresAt: Date.now() + 3600_000 }), new Response(JSON.stringify(body), { status }))
    assert.equal(await gw.accessToken(store, 'svc', store.connectors().svc, { f: late }), 'new-at')
    assert.deepEqual([store.logins().svc.refreshToken, store.logins().svc.error], ['new-rt', undefined])
  }
})
