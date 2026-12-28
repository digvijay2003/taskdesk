// `taskdesk rename` keeps the sign-in: the gateway's login, the max-age limit and the kept tool list go to the new name.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckrename-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, '.config', 'taskdesk')
process.env.TASKDESK_KIT_SECRETS = 'file'
const bin = path.join(root, 'bin')
fs.mkdirSync(bin)
fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
process.env.PATH = `${bin}:${process.env.PATH}`
const { loadConnectors, removeConnector, renameConnector, saveConnectors } = await import('../lib/connectors.mjs')
const { loadLogins, saveLogin } = await import('../lib/gateway.mjs')
const { readCache, writeCache } = await import('../lib/protected.mjs')
const { loadSignins, recordSignin, setMaxAge } = await import('../lib/signin.mjs')

const remote = { source: 'url', type: 'http', url: 'https://mcp.example.com/mcp', login: 'login' }

test("rename takes the gateway's login along", () => {
  saveConnectors({ notes: remote })
  saveLogin('notes', { serverUrl: remote.url, accessToken: 'a', refreshToken: 'r', clientId: 'x' })

  assert.equal(renameConnector('notes', 'notes-work').login, true)

  assert.equal(loadLogins()['notes-work']?.refreshToken, 'r')
  assert.equal(loadLogins().notes, undefined)
})

test('rename keeps the max-age limit of a Google account', () => {
  const google = { source: 'recipe', recipe: 'google', type: 'stdio', command: 'uvx', args: ['workspace-mcp@1.0.0'], env: { WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google', USER_GOOGLE_EMAIL: 'a@example.com' }, email: 'a@example.com' }
  saveConnectors({ google })
  setMaxAge('google', 7)
  recordSignin('google', '2026-01-01T00:00:00Z')

  renameConnector('google', 'google-work')

  assert.deepEqual(loadSignins(), { 'google-work': { maxAgeDays: 7, signedInAt: '2026-01-01T00:00:00.000Z' } })
})

test('a sealed connector stays sealed and names its old name for Dreamshift to move the seal', () => {
  saveConnectors({ notes: { ...remote, level: 'approval', sealed: { at: 1 } } })

  renameConnector('notes', 'notes-2')

  assert.deepEqual(Object.keys(loadConnectors()), ['notes-2'])
  assert.deepEqual(loadConnectors()['notes-2'].sealed, { at: 1 })
  assert.deepEqual(loadConnectors()['notes-2'].was, ['notes'])
})

test('a sealed connector keeps the tool list chats see under its new name; remove takes it and the limit along', () => {
  const store = { dir: process.env.TASKDESK_KIT_HOME }
  const kept = { init: { serverInfo: { name: 'notes' } }, tools: [{ name: 'list_notes' }] }
  const leftover = { tools: [{ name: 'of_a_removed_account' }] }
  saveConnectors({ notes: { ...remote, level: 'approval', sealed: { at: 1 } }, other: remote })
  writeCache(store, 'notes', kept)
  writeCache(store, 'notes-work', leftover)
  writeCache(store, 'other-2', leftover)
  setMaxAge('notes', 7)

  renameConnector('notes', 'notes-work')
  assert.deepEqual(readCache(store, 'notes-work'), kept)
  assert.equal(readCache(store, 'notes'), null)
  renameConnector('other', 'other-2')
  assert.equal(readCache(store, 'other-2'), null, 'a leftover is not its own')

  removeConnector('notes-work')
  assert.equal(readCache(store, 'notes-work'), null)
  assert.equal(loadSignins()['notes-work'], undefined)
})
