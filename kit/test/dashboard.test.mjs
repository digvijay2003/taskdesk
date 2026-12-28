// Coordinator status page (lib/dashboard.mjs): CI rollups gh answers with null, and the loopback host guard.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allowedHost, ci, errorLine } from '../lib/dashboard.mjs'

test('ci reads a null rollup as no checks', () => {
  assert.equal(ci(null), 'none')
  assert.equal(ci(undefined), 'none')
  assert.equal(ci([null]), 'none')
  assert.equal(ci([{ status: 'COMPLETED', conclusion: 'SUCCESS' }]), 'green')
  assert.equal(ci([{ status: 'IN_PROGRESS' }]), 'running')
  assert.equal(ci([{ state: 'ERROR' }]), 'failed')
})

test('allowedHost takes loopback names only, never a bare .localhost', () => {
  for (const h of ['localhost', '127.0.0.1', '[::1]', 'status.localhost', 'a.b.localhost']) assert.equal(allowedHost(h), true, h)
  for (const h of ['', '.localhost', 'foo..localhost', 'evil.com', 'localhost.evil.com']) assert.equal(allowedHost(h), false, h)
})

test('errorLine: the last line of a failed answer, at most 200 characters, never half an emoji', () => {
  assert.equal(errorLine('', 'boom'), 'boom')
  assert.equal(errorLine('first\nlast line', 'boom'), 'last line')
  assert.equal(errorLine('', `${'a'.repeat(199)}📅tail`), 'a'.repeat(199))
  assert.equal(errorLine('', `${'a'.repeat(200)}📅tail`), 'a'.repeat(200))
})