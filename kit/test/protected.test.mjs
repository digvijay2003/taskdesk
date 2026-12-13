import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { grantDir, grantOf, readOnlyTool } from '../lib/protected.mjs'

test('readOnlyTool: only an exact readOnlyHint of true passes', () => {
  const cache = { tools: [{ name: 'read_thing', annotations: { readOnlyHint: true } }, { name: 'write_thing', annotations: { readOnlyHint: false } }, { name: 'plain_thing' }] }
  assert.equal(readOnlyTool(cache, 'read_thing'), true)
  assert.equal(readOnlyTool(cache, 'write_thing'), false)
  assert.equal(readOnlyTool(cache, 'plain_thing'), false)
  assert.equal(readOnlyTool(cache, 'missing_thing'), false)
  assert.equal(readOnlyTool(cache, undefined), false)
  assert.equal(readOnlyTool(null, 'read_thing'), false)
  assert.equal(readOnlyTool({}, 'read_thing'), false)
  for (const hint of [1, 'true'])
    assert.equal(readOnlyTool({ tools: [{ name: 'x', annotations: { readOnlyHint: hint } }] }, 'x'), false, String(hint))
})

test('grantOf: valid headers give a read grant, exact write mode gives write', () => {
  const req = headers => ({ headers })
  const good = { 'x-taskdesk-grant': 'abc123', 'x-taskdesk-grant-token': 'tokentokentoken' }
  assert.deepEqual(grantOf(req(good)), { id: 'abc123', token: 'tokentokentoken', mode: 'read', scopes: null, expiresAt: undefined })
  assert.equal(grantOf(req({ ...good, 'x-taskdesk-grant-mode': 'write' })).mode, 'write')
  assert.equal(grantOf(req({ ...good, 'x-taskdesk-grant-mode': 'WRITE' })).mode, 'read')
})

test('grantOf: scopes and expiry parse, bad values fall back', () => {
  const req = headers => ({ headers })
  const good = { 'x-taskdesk-grant': 'abc123', 'x-taskdesk-grant-token': 'tokentokentoken' }
  const g = grantOf(req({ ...good, 'x-taskdesk-grant-scopes': 'scope.read  scope.write ', 'x-taskdesk-grant-expires': '1893456000000' }))
  assert.deepEqual(g.scopes, ['scope.read', 'scope.write'])
  assert.equal(g.expiresAt, 1893456000000)
  assert.equal(grantOf(req({ ...good, 'x-taskdesk-grant-expires': 'soon' })).expiresAt, undefined)
})

test('grantOf: short or missing id/token is no grant', () => {
  const req = headers => ({ headers })
  const good = { 'x-taskdesk-grant': 'abc123', 'x-taskdesk-grant-token': 'tokentokentoken' }
  assert.equal(grantOf(req({})), null)
  assert.equal(grantOf(req({ ...good, 'x-taskdesk-grant': 'abc' })), null)
  assert.equal(grantOf(req({ ...good, 'x-taskdesk-grant': 'abc!23' })), null)
  assert.equal(grantOf(req({ ...good, 'x-taskdesk-grant-token': 'short' })), null)
})

test('grantDir: the grant lives under the person folder', () => {
  assert.ok(grantDir('alice', 'abc123').endsWith(path.join('alice', 'abc123')))
  assert.ok(grantDir('bob-smith', 'grant-42').endsWith(path.join('bob-smith', 'grant-42')))
})

test('grantDir: characters outside a-z0-9_- never reach the path', () => {
  assert.ok(grantDir('alice', '../etc/passwd').endsWith(path.join('alice', 'etcpasswd')))
  assert.equal(path.basename(grantDir('alice', 'Ab_C-d9')), 'Ab_C-d9')
})
