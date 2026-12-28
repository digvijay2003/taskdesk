// The token endpoint retry rule (lib/tokenretry.cjs): the shared cases (also run by the phone apps), the loop, and
// that the desktop app's copy is the same file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(import.meta.url)
const R = require('../lib/tokenretry.cjs')
const cases = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared', 'oauth', 'tokenretry.cases.json'), 'utf8'))

test('the shared cases: what a failure means', () => {
  for (const c of cases.failure) assert.equal(R.tokenFailure(c.in), c.kind, c.name)
})

test('the shared cases: how long to wait', () => {
  for (const c of cases.wait) assert.equal(R.retryWait(c.tries, { retryAfter: c.retryAfter, elapsedMs: c.elapsedMs ?? 0 }), c.ms, c.name)
})

test('the shared cases: the words', () => {
  for (const c of cases.text) assert.equal(R.failureText(c.kind, c.why), c.text, c.kind)
})

test('the desktop app carries the same file', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, 'electron', 'tokenretry.cjs'), 'utf8'), fs.readFileSync(path.join(ROOT, 'kit', 'lib', 'tokenretry.cjs'), 'utf8'))
})

/** A clock and sleep that move together, without real waiting. */
const fakeTime = () => {
  let t = 0
  const slept = []
  return { now: () => t, sleep: async (ms) => { slept.push(ms); t += ms }, slept }
}

test('a blip of the provider is tried again and works', async () => {
  const tm = fakeTime()
  const answers = [{ ok: false, status: 500, error: 'internal_failure' }, { ok: true, token: 'AT' }]
  const r = await R.retryToken(async () => answers.shift(), tm)
  assert.deepEqual(r, { ok: true, token: 'AT' })
  assert.deepEqual(tm.slept, [500])
})

test('a lasting outage ends after three tries with its kind', async () => {
  const tm = fakeTime()
  let n = 0
  const r = await R.retryToken(async () => (n++, { ok: false, status: 503, error: 'temporarily_unavailable' }), tm)
  assert.equal(n, 3)
  assert.equal(r.kind, 'temporary')
  assert.equal(r.tries, 3)
  assert.deepEqual(tm.slept, [500, 2000])
})

test('no answer counts as temporary, a refused sign-in is never tried again', async () => {
  const tm = fakeTime()
  const answers = [() => { throw new Error('fetch failed') }, () => ({ ok: false, status: 400, error: 'invalid_grant' })]
  let n = 0
  const r = await R.retryToken(async () => (n++, answers.shift()()), tm)
  assert.equal(n, 2)
  assert.equal(r.kind, 'signin')
  assert.deepEqual(tm.slept, [500])
  const t2 = fakeTime()
  const net = await R.retryToken(async () => { throw new Error('fetch failed') }, t2)
  assert.equal(net.kind, 'temporary')
  assert.equal(net.network, true)
  assert.equal(net.why, 'fetch failed')
  // The reason kept is cut at 60 characters: a whole emoji, never half of one.
  const long = await R.retryToken(async () => { throw new Error(`${'x'.repeat(59)}📅tail`) }, t2)
  assert.equal(long.why, `${'x'.repeat(59)}📅`)
})

test('a hung try that took the whole budget is not repeated', async () => {
  let t = 0
  let n = 0
  const r = await R.retryToken(async () => { n++; t += 20_000; return { ok: false, network: true } }, { now: () => t, sleep: async () => {} })
  assert.equal(n, 1)
  assert.equal(r.kind, 'temporary')
})
