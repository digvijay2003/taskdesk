import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PACKAGE_CLIENT, microsoftClient, ms365Pin } from '../lib/msclient.mjs'
import { envOf } from '../lib/login.mjs'
import { CONFIG_DIR } from '../lib/util.mjs'

// A Dreamshift Cloud server's file (made up ids).
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'msclient-'))
const cloud = { phone: '00000000-0000-4000-8000-000000000001', desktop: '00000000-0000-4000-8000-000000000002' }
fs.writeFileSync(path.join(dir, 'microsoft.json'), JSON.stringify(cloud))
const on = { TASKDESK_OAUTH_DIR: dir }
const missing = { TASKDESK_OAUTH_DIR: path.join(dir, 'nope') }

const open = { recipe: 'ms365', env: { MS365_MCP_TOKEN_CACHE_PATH: '/tmp/x/token-cache.json' } }
const env = { MS365_MCP_TOKEN_CACHE_PATH: '/tmp/x/token-cache.json' }
const noCache = { exists: () => false, base: on }
const signedIn = { exists: () => true, base: on }

test('no Microsoft app of Dreamshift in the repository (it belongs to its publisher)', () => {
  assert.equal(fs.existsSync(new URL('../microsoft-client.json', import.meta.url)), false)
})

test('microsoftClient: the Cloud file, nothing on a self-hosted install, off turns it off', () => {
  assert.deepEqual(microsoftClient(on), cloud)
  assert.equal(microsoftClient(missing), null)
  assert.equal(microsoftClient({ ...on, TASKDESK_MICROSOFT_CLIENT: 'off' }), null)
  assert.equal(microsoftClient({ ...on, TASKDESK_CLOUD_CLIENTS: 'off' }), null)
  assert.notEqual(cloud.desktop, PACKAGE_CLIENT)
})

test('ms365Pin: an open connector not signed in yet gets the Cloud desktop app; a self-hosted one keeps the package app', () => {
  assert.equal(ms365Pin(open, env, noCache), cloud.desktop)
  assert.equal(ms365Pin(open, env, { ...noCache, base: missing }), null)
  assert.equal(ms365Pin(open, env, { ...noCache, base: { ...on, TASKDESK_MICROSOFT_CLIENT: 'off' } }), null)
})

test('ms365Pin: one already signed in keeps its app until it signs in again', () => {
  assert.equal(ms365Pin(open, env, signedIn), null)
  assert.equal(ms365Pin(open, env, { ...signedIn, fresh: true }), cloud.desktop)
})

test('ms365Pin: its own app, a protected connector and other recipes stay as they are', () => {
  assert.equal(ms365Pin({ ...open, env: { ...open.env, MS365_MCP_CLIENT_ID: 'mine' } }, env, { ...noCache, fresh: true }), null)
  assert.equal(ms365Pin(open, { ...env, MS365_MCP_CLIENT_ID: 'mine' }, noCache), null)
  assert.equal(ms365Pin({ ...open, protected: { provider: 'microsoft' } }, env, noCache), null)
  assert.equal(ms365Pin({ recipe: 'google', env: {} }, {}, noCache), null)
})

test('ms365Pin and login envOf expand ${TASKDESK_KIT_HOME} to CONFIG_DIR', () => {
  const tpl = '${TASKDESK_KIT_HOME}/ms365/token-cache.json'
  const expected = `${CONFIG_DIR}/ms365/token-cache.json`
  assert.equal(envOf({ env: { MS365_MCP_TOKEN_CACHE_PATH: tpl } }).MS365_MCP_TOKEN_CACHE_PATH, expected)
  let checkedPath = null
  const pinned = ms365Pin(
    { recipe: 'ms365', env: { MS365_MCP_TOKEN_CACHE_PATH: tpl } },
    { MS365_MCP_TOKEN_CACHE_PATH: tpl },
    { base: on, exists: (p) => { checkedPath = p; return true } },
  )
  assert.equal(checkedPath, expected)
  assert.equal(pinned, null)
})
