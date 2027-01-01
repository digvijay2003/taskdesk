// The one list of key formats (lib/keyformats.mjs) and its three users: the mask's pattern, the memory store's
// refusal and the private scan. The fake keys are put together at run time, so this file stays clean for the scanner.
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { keyIn, keyPattern } from '../lib/keyformats.mjs'
import { secretIn } from '../lib/memstore.mjs'
import { loadConfig, scanText } from '../lib/privatescan.mjs'

const config = loadConfig(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'))
const j = (...p) => p.join('')

const KEYS = [
  ['an API key', j('sk-ant-', 'api03-', 'A1b2'.repeat(10))],
  ['an API key', j('sk-or-', 'v1-', 'c3d4'.repeat(10))],
  ['an API key', j('sk-', 'e5F6'.repeat(10))],
  ['an API key', j('sk-', 'Ab3_Cd4-Ef5_Gh6-Ij7_Kl')], // a LiteLLM proxy key: 22 characters
  ['an API key', j('gsk', '_', 'p7Q8'.repeat(13))],
  ['an API key', j('xai', '-', 'r9S0'.repeat(20))],
  ['an API key', j('hf', '_', 't1U2'.repeat(9))],
  ['a Stripe key', j('sk_', 'live_', 'G7h8'.repeat(6))],
  ['a GitHub token', j('ghp', '_', 'i9J0'.repeat(9))],
  ['a GitHub token', j('github', '_pat_', 'k1L2'.repeat(14))],
  ['a GitLab token', j('glpat', '-', 'm3N4'.repeat(6))],
  ['a Linear key', j('lin', '_api_', 'v3W4'.repeat(10))],
  ['a HubSpot token', j('pat', '-na1-', '1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d')],
  ['a Slack token', j('xoxb', '-1234-5678-abcd')],
  ['a Slack token', j('xoxe', '-1-', 'y5Z6'.repeat(6))],
  ['a Slack token', j('xapp', '-1-A0B1C2D3E4')],
  ['an AWS key', j('AKIA', 'Q'.repeat(16))],
  ['an AWS key', j('ASIA', 'R'.repeat(16))],
  ['a Google API key', j('AIza', 'x'.repeat(35))],
  ['a Google token', j('ya29', '.', 'z'.repeat(80))],
  ['a Google token', j('1/', '/0g', 'y'.repeat(80))],
  ['a token (JWT)', j('eyJ', 'a'.repeat(12), '.eyJ', 'b'.repeat(12), '.', 'c'.repeat(12))],
  ['a 1Password token', j('ops', '_', 'eyJz', 'w+x/'.repeat(12), 'y=')],
  ['an npm token', j('npm', '_', 'N5o6'.repeat(9))],
]

test('a whole key of every format is masked, refused by the memory store and found by the private scan', () => {
  for (const [what, key] of KEYS) {
    const text = `push failed with ${key} today`
    assert.equal(text.replace(keyPattern('any'), '[hidden]'), 'push failed with [hidden] today', key)
    assert.equal(keyIn(text), what, key)
    assert.equal(secretIn(text), what, key)
    assert.deepEqual(scanText(text, { config }).map((f) => f.rule), ['token'], key)
  }
  const jwt = KEYS.find(([what]) => what === 'a token (JWT)')[1]
  for (const text of [`Authorization: Bearer ${jwt}`, `token=${jwt}`]) assert.equal(text.replace(keyPattern('any'), '[hidden]'), text.replace(jwt, '[hidden]'))
})

test('a JWT after a hyphen is still a JWT: masked, refused and found', () => {
  const jwt = KEYS.find(([what]) => what === 'a token (JWT)')[1]
  for (const text of [`x-${jwt}`, `key=x-${jwt}`, `header X-Auth: x-${jwt} sent`]) {
    assert.equal(text.replace(keyPattern('any'), '[hidden]'), text.replace(jwt, '[hidden]'), text)
    assert.equal(secretIn(text), 'a token (JWT)', text)
    assert.deepEqual(scanText(text, { config }).map((f) => f.rule), ['token'], text)
  }
  // Inside a word it is no JWT start.
  assert.equal(keyIn(`abc${jwt}`), null)
})

test('words that only look like a prefix pass: prose with sk- and xoxo', () => {
  for (const text of [
    j('sk-', 'learn-style-estimators-everywhere'),
    j('see the sk-', 'learn_and_scipy-docs-for-more-info'),
    j('xoxo', '-hugs-and-kisses-from-all-of-us'),
    j('xoxb', '-…'),
  ]) {
    assert.equal(text.replace(keyPattern('any'), '[hidden]'), text, text)
    assert.equal(keyIn(text), null, text)
    assert.equal(secretIn(text), null, text)
    assert.deepEqual(scanText(text, { config }), [], text)
  }
  // A real sk- key has a digit early on: the 22-character LiteLLM key above is still refused.
  assert.equal(secretIn(j('sk-', 'Ab3_Cd4-Ef5_Gh6-Ij7_Kl')), 'an API key')
})

test('OpenAI keys without a digit early on are still masked and refused', () => {
  // Random keys can hold no digit in their first 40 characters: the sub-prefix or a capital letter still names them.
  for (const key of [
    j('sk-', 'proj-', 'abcdefghij_klmnopqrst-uvwxyzabcd_efghijklmn-opqrstuvwx'),
    j('sk-', 'svcacct-', 'abcdefghij_klmnopqrst-uvwxyzabcd_efghijklmn-opqrstuvwx'),
    j('sk-', 'admin-', 'abcdefghij_klmnopqrst-uvwxyzabcd_efghijklmn-opqrstuvwx'),
    j('sk-', 'abcdefghijKLMNOPqrstuvwxyzABCDEFghijklmnopqrstuvwx'),
  ]) {
    assert.equal(`key ${key}`.replace(keyPattern('any'), '[hidden]'), 'key [hidden]', key)
    assert.equal(keyIn(key), 'an API key', key)
    assert.equal(secretIn(`use ${key}`), 'an API key', key)
  }
})

test('a Slack token cut before its second hyphen is still masked', () => {
  const cut = j('xoxb', '-1234567')
  assert.equal(`token ${cut}`.replace(keyPattern('any'), '[hidden]'), 'token [hidden]')
  assert.equal(keyIn(cut), null)
  assert.equal(j('xoxo', '-hugs').replace(keyPattern('any'), '[hidden]'), j('xoxo', '-hugs'))
})

test('a key cut short is masked; the checks that refuse or report one let it and placeholders pass', () => {
  for (const cut of [j('sk-ant-', 'oat01-abc'), j('xoxp', '-99-zz'), j('ghp', '_', 'Q'.repeat(24)), j('ya29', '.', 'abcdefghijkl')]) {
    assert.equal(`key ${cut}`.replace(keyPattern('any'), '[hidden]'), 'key [hidden]', cut)
    assert.equal(keyIn(cut), null, cut)
    assert.deepEqual(scanText(`key ${cut}`, { config }), [], cut)
  }
  for (const text of ['sk-ant-…', 'xoxb-…', 'xapp-1-…', 'ghp_xxx', 'npm_config_user_agent', 'task-list-sync and desk-top', 'https://example.com/1//x']) {
    assert.equal(text.replace(keyPattern('any'), '[hidden]'), text, text)
  }
})
