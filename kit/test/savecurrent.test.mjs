// A switch saves the terminal's login under the account it belongs to (lib/accounts.mjs saveCurrent), never under the
// one the index names last: a login made outside the kit (`claude auth login --console/--sso`, which the app runs for
// Console and SSO, or /login) changes the live login but not the index (#4659). When the live access token has run
// out, the save renews it first and asks Anthropic whose it is. Network, profile endpoint and token endpoint are
// fakes; HOME / TASKDESK_KIT_HOME are temp folders and the kit's file store holds the logins.
// Run: node --test test/savecurrent.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cksavecurrent-')))
process.on('exit', () => fs.rmSync(root, { recursive: true, force: true }))
const kitHome = path.join(root, 'kit')
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = kitHome
process.env.TASKDESK_KIT_SECRETS = 'file'
const accounts = await import('../lib/accounts.mjs')
const secrets = await import('../lib/secrets.mjs')

const A = 'ann@example.com' // her subscription, saved with `taskdesk account add`
const B = 'ann.private@example.com' // a second one, saved the same way
const S = 'ann@corp.example.com' // the company's account, signed in from the app (claude auth login --sso)
const H = 3600_000
const creds = (rt, expiresAt) => ({ accessToken: `at-${rt}`, refreshToken: rt, expiresAt, scopes: ['user:inference', 'user:profile'], subscriptionType: 'max' })

// Anthropic: whose login an access token is, and a renewal per refresh token (a used one is gone).
let net
function anthropic(owners, { down = false } = {}) {
  net = { owners: { ...owners }, used: new Set(), renewals: 0, down }
}
globalThis.fetch = async (url, opts) => {
  if (net.down) throw new Error('offline')
  if (/oauth\/profile$/.test(String(url))) {
    const email = net.owners[String(opts?.headers?.Authorization ?? '').replace(/^Bearer at-/, '')]
    if (!email) return new Response('{}', { status: 401 })
    return new Response(JSON.stringify({ account: { email, uuid: `uuid-${email}` }, organization: { name: 'Org', uuid: 'org-1' } }), { status: 200 })
  }
  assert.match(String(url), /\/v1\/oauth\/token$/, `no other call expected: ${url}`)
  const rt = JSON.parse(opts.body).refresh_token
  if (net.used.has(rt) || !net.owners[rt]) return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
  net.used.add(rt)
  net.renewals++
  const next = `${rt}+`
  net.owners[next] = net.owners[rt]
  return new Response(JSON.stringify({ access_token: `at-${next}`, refresh_token: next, expires_in: 8 * 3600 }), { status: 200 })
}

const liveFile = path.join(root, '.claude', '.credentials.json')
const slotRt = email => JSON.parse(secrets.keychainRead('taskdesk-accounts', email) ?? 'null')?.claudeAiOauth?.refreshToken ?? null
const liveRt = () => JSON.parse(fs.readFileSync(liveFile, 'utf8')).claudeAiOauth.refreshToken
const index = () => JSON.parse(fs.readFileSync(path.join(kitHome, 'accounts.json'), 'utf8'))

/** A and B saved, the index says the terminal uses A; the live login is `liveCreds`. */
function setup(liveCreds) {
  fs.rmSync(kitHome, { recursive: true, force: true })
  fs.mkdirSync(kitHome, { recursive: true })
  const now = Date.now()
  secrets.keychainWrite('taskdesk-accounts', A, JSON.stringify({ claudeAiOauth: creds('rt-a', now + 6 * H), oauthAccount: { emailAddress: A } }))
  secrets.keychainWrite('taskdesk-accounts', B, JSON.stringify({ claudeAiOauth: creds('rt-b', now + 6 * H), oauthAccount: { emailAddress: B } }))
  fs.writeFileSync(path.join(kitHome, 'accounts.json'), JSON.stringify({ active: A, accounts: [{ email: A }, { email: B }] }))
  fs.mkdirSync(path.dirname(liveFile), { recursive: true })
  fs.writeFileSync(liveFile, JSON.stringify({ claudeAiOauth: liveCreds, mcpOAuth: {} }))
}

test('a login made outside the kit whose access token ran out is saved as its own account, not as the last one used', async () => {
  // S signed in yesterday outside the kit; the computer slept, so its access token ran out. The index still says A.
  setup(creds('rt-s', Date.now() - 2 * H))
  anthropic({ 'rt-a': A, 'rt-b': B, 'rt-s': S })

  const r = await accounts.use(B)
  assert.equal(r.from, S, 'the switch names the login it left by its own account')
  assert.equal(slotRt(A), 'rt-a', "A's saved login stays A's")
  assert.equal(slotRt(S), 'rt-s+', "S's login is kept under S, renewed")
  assert.equal(liveRt(), 'rt-b')

  await accounts.use(A)
  assert.equal(index().active, A)
  assert.equal(liveRt(), 'rt-a', 'back on A, the terminal runs on A')
})

test('the account the terminal used, renewed by Claude Code since it was saved, is saved with its newest login', async () => {
  // The terminal used A all day: Claude Code renewed its login (rt-a is used up), then it lay idle overnight.
  setup(creds('rt-a2', Date.now() - 2 * H))
  anthropic({ 'rt-a2': A, 'rt-b': B })

  const r = await accounts.use(B)
  assert.equal(r.from, A)
  const saved = slotRt(A)
  assert.ok(saved?.startsWith('rt-a2') && !net.used.has(saved), `A's newest login is saved and still usable (saved: ${saved})`)
  assert.ok(!r.unsaved)
})

test('without an answer from Anthropic, only the login saved for the recorded account is saved', async () => {
  setup(creds('rt-s', Date.now() - 2 * H))
  anthropic({}, { down: true })
  const r = await accounts.use(B)
  assert.equal(r.unsaved, true, 'the switch says the login it left was not saved')
  assert.equal(slotRt(A), 'rt-a', "another account's login never goes into A's slot")
  assert.equal(slotRt(S), null)

  // The same login as A's saved one: that is A's.
  setup(creds('rt-a', Date.now() - 2 * H))
  anthropic({}, { down: true })
  assert.equal(await accounts.saveCurrent(), A)
  assert.equal(slotRt(A), 'rt-a')
})
