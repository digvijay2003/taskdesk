import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { connectPrompt } from '../../server/connectprompt.ts'
import { gatewayRedirect, loopbackRedirect } from '../../server/oauthcallback.ts'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'taskdesk-catalog-login-'))
process.env.HOME = process.env.USERPROFILE = home
process.env.TASKDESK_KIT_HOME = home
after(() => fs.rmSync(home, { recursive: true, force: true }))
const { recipes, resolve } = await import('../lib/catalog.mjs')
const { startLogin } = await import('../lib/gateway.mjs')
const { writeJson } = await import('../lib/util.mjs')

const liveHost = process.env.TASKDESK_TEST_LIVE_CONNECTOR_HOST
const observations = JSON.parse(fs.readFileSync(new URL('./fixtures/catalog-login.json', import.meta.url)))
const testIssuer = {
  issuer: 'https://issuer.example.com',
  authorization_endpoint: 'https://issuer.example.com/consent',
  token_endpoint: 'https://issuer.example.com/token',
  registration_endpoint: 'https://issuer.example.com/clients',
}
const kitRedirect = 'http://localhost:53682/callback'
const desktopRedirect = loopbackRedirect('http://127.0.0.1:49152/oauth/cb')

// #1321 recorded registration outcomes. Where discovery documents are unavailable,
// use the same test issuer; never send a registration request during an offline run.
function recordedFetch(row, expectedRedirect) {
  const server = row.url ?? row.add
  const metadata = row.metadata ?? testIssuer
  const protectedUrl = row.resourceDocument ?? new URL('/.well-known/oauth-protected-resource', server).href
  const metadataUrl = row.metadataDocument ?? new URL('/.well-known/oauth-authorization-server', metadata.issuer).href
  return async (input, init = {}) => {
    const url = String(input)
    if (url === protectedUrl)
      return Response.json({ resource: row.resource ?? server, authorization_servers: [metadata.issuer] })
    if (url === metadataUrl) return Response.json(metadata)
    if (url !== metadata.registration_endpoint || init.method !== 'POST') return new Response(null, { status: 404 })
    const body = JSON.parse(init.body)
    assert.deepEqual(body.redirect_uris, [expectedRedirect])
    assert.ok(body.grant_types.includes('authorization_code'))
    assert.ok(body.grant_types.includes('refresh_token'))
    assert.ok(body.response_types.includes('code'))
    assert.equal(body.token_endpoint_auth_method, 'none')
    if (row.public !== 'ok' && new URL(body.redirect_uris[0]).protocol === 'https:')
      return Response.json({ error_description: row.public }, { status: 400 })
    return Response.json({ client_id: 'catalog-test-client' }, { status: 201 })
  }
}

async function liveConnector(add) {
  if (add.startsWith('https:')) return { type: 'http', url: add }
  const found = await resolve(add)
  assert.ok(found, 'Cannot resolve ' + add)
  if (found.kind === 'recipe') return found.server
  assert.ok(!found.headers.some(h => h.secret || /\{[^}]+\}/.test(h.value ?? '')), add + ' needs a key')
  return { type: found.transport, url: found.url }
}

// The browser sign-ins the fixture recorded (id = the connector's name, `add` = what `taskdesk add` takes), each as the
// connect brief's pick (server/connectorpicks.ts `Pick`).
for (const [id, recorded] of Object.entries(observations)) {
  const entry = { id, title: id, about: '', how: 'login', add: recorded.add }
  test('catalog browser sign-in: ' + entry.id, async t => {
    const row = observations[entry.id]
    if (!liveHost) {
      assert.ok(row, 'Missing registration results for ' + entry.id)
      assert.ok(typeof row.add === 'string' && row.add.length, 'Missing add target for ' + entry.id)
      assert.ok(typeof row.public === 'string' && row.public.length, 'Missing public callback result')
      assert.ok(Object.hasOwn(row, 'metadata'), 'Missing discovery fixture for ' + entry.id)
      t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected network request in catalog replay') })
    }
    const connector = liveHost
      ? await liveConnector(entry.add)
      : recipes()[entry.add]?.server ?? { type: 'http', url: row.url ?? entry.add }
    writeJson(path.join(home, 'connectors.json'), { connectors: { [entry.id]: connector } })

    const serverRedirect = gatewayRedirect(liveHost || 'taskdesk.example.com', 'alice', entry.id)
    assert.ok(serverRedirect, 'Invalid public callback hostname')
    for (const redirect of [kitRedirect, desktopRedirect, serverRedirect]) {
      const f = liveHost ? fetchWithTimeout : recordedFetch(row, redirect)
      const login = startLogin(entry.id, { f, redirect: redirect === kitRedirect ? undefined : redirect })
      if (redirect === serverRedirect && row && row.public !== 'ok') {
        await assert.rejects(login, /client registration failed \(400: .*?(redirect|allowlist)/i)
        assert.ok(connectPrompt(entry, { shared: true, failed: row.public }).includes('taskdesk gateway login ' + entry.id + ' --start'))
        continue
      }
      const { url } = await login
      const authorize = new URL(url)
      assert.equal(authorize.protocol, 'https:')
      assert.equal(authorize.searchParams.get('redirect_uri'), redirect)
      assert.ok(authorize.searchParams.get('client_id'))
      if (!liveHost) {
        assert.equal(authorize.origin + authorize.pathname, (row.metadata ?? testIssuer).authorization_endpoint)
        assert.equal(authorize.searchParams.get('client_id'), connector.oauthClient?.id ?? 'catalog-test-client')
        assert.equal(authorize.searchParams.get('resource'), row.resource ?? connector.url)
      }
    }
  })
}

function fetchWithTimeout(input, init) {
  return fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(15000) })
}
