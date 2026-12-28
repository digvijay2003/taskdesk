// lib/chrome.mjs when macOS blocks access to Chrome's data (privacy: Full Disk Access): the Chrome step
// is skipped with one warning instead of failing `taskdesk use`. A fake Chrome folder
// (TASKDESK_KIT_CHROME_DIR) stands in for the real one; files made unreadable with chmod 000 give the same
// EACCES/EPERM the privacy block gives. The real Chrome app is never quit or started, the Keychain is not
// touched, and HOME / TASKDESK_KIT_HOME are temp folders.
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { encodeBatch, logRecord, readDb } from '../lib/leveldb.mjs'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckchrome-')))
const CHROME = path.join(root, 'Chrome')
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit')
process.env.TASKDESK_KIT_CHROME_DIR = CHROME
const chrome = await import('../lib/chrome.mjs')
const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'dreamshift')
const skip = process.getuid?.() === 0 ? 'root ignores file modes' : false

const varint = n => {
  const out = []
  while (n >= 0x80) {
    out.push((n % 128) | 0x80)
    n = Math.floor(n / 128)
  }
  out.push(n)
  return Buffer.from(out)
}
const lp = s => Buffer.concat([varint(Buffer.byteLength(s)), Buffer.from(s)])
const storage = dir => path.join(CHROME, dir, 'Local Extension Settings', chrome.EXTENSION)

/** A fresh fake Chrome: Local State with one profile whose extension is signed in to `uuid`. */
function makeChrome(uuid) {
  fs.rmSync(CHROME, { recursive: true, force: true })
  const db = storage('Default')
  fs.mkdirSync(db, { recursive: true })
  fs.writeFileSync(path.join(CHROME, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }))
  fs.writeFileSync(path.join(CHROME, 'Default', 'Cookies'), 'not a real cookie database')
  const edit = Buffer.concat([varint(1), lp('leveldb.BytewiseComparator'), varint(2), varint(3), varint(3), varint(4), varint(4), varint(0)])
  fs.writeFileSync(path.join(db, 'MANIFEST-000002'), logRecord(0, edit))
  fs.writeFileSync(path.join(db, 'CURRENT'), 'MANIFEST-000002\n')
  fs.writeFileSync(path.join(db, '000003.log'), logRecord(0, encodeBatch(1, [{ key: 'accountUuid', value: JSON.stringify(uuid) }])))
}

const snapshot = () => fs.readdirSync(storage('Default')).map(n => [n, fs.statSync(path.join(storage('Default'), n)).size])

test('readable fake Chrome: the profile and its account are listed', () => {
  makeChrome('uuid-a')
  assert.deepEqual(
    chrome.extensionProfiles().map(p => [p.dir, p.name, p.accountUuid, p.error]),
    [['Default', 'Work', 'uuid-a', undefined]],
  )
})

test('Local State blocked: listing throws a blocked error, use skips Chrome without changing anything', { skip }, () => {
  makeChrome('uuid-a')
  const before = snapshot()
  fs.chmodSync(path.join(CHROME, 'Local State'), 0o000)
  try {
    assert.equal(chrome.chromeInstalled(), true)
    assert.throws(() => chrome.extensionProfiles(), err => chrome.isBlocked(err))
    const r = chrome.switchChrome({ accountUuid: 'uuid-b' }, ['uuid-a', 'uuid-b'])
    assert.equal(r.blocked, true)
    assert.deepEqual([r.changed, r.failed], [[], []])
  } finally {
    fs.chmodSync(path.join(CHROME, 'Local State'), 0o600)
  }
  assert.deepEqual(snapshot(), before)
  assert.equal(readDb(storage('Default')).values.get('accountUuid'), '"uuid-a"')
})

test('extension storage blocked: the whole Chrome step is skipped, not reported per profile', { skip }, () => {
  makeChrome('uuid-a')
  fs.chmodSync(path.join(storage('Default'), 'CURRENT'), 0o000)
  try {
    assert.throws(() => chrome.extensionProfiles(), err => chrome.isBlocked(err))
    const r = chrome.switchChrome({ accountUuid: 'uuid-b' }, ['uuid-a', 'uuid-b'])
    assert.equal(r.blocked, true)
    assert.deepEqual(r.unreadable, [])
  } finally {
    fs.chmodSync(path.join(storage('Default'), 'CURRENT'), 0o600)
  }
  assert.equal(readDb(storage('Default')).values.get('accountUuid'), '"uuid-a"')
})

test('Cookies blocked mid-switch: the profile stays as it was and the result says blocked', { skip }, () => {
  makeChrome('uuid-a')
  const before = snapshot()
  fs.chmodSync(path.join(CHROME, 'Default', 'Cookies'), 0o000)
  try {
    const r = chrome.switchChrome({ accountUuid: 'uuid-b' }, ['uuid-a', 'uuid-b'])
    assert.equal(r.blocked, true)
    assert.deepEqual([r.changed, r.failed], [[], []])
  } finally {
    fs.chmodSync(path.join(CHROME, 'Default', 'Cookies'), 0o600)
  }
  assert.deepEqual(snapshot(), before)
  assert.equal(readDb(storage('Default')).values.get('accountUuid'), '"uuid-a"')
})

test('the warning names the fix and the account to switch to', () => {
  const hint = chrome.blockedHint('me@example.com')
  assert.match(hint, /^Chrome: not switched\. macOS blocks access to Chrome's data for this app\./)
  assert.match(hint, /System Settings › Privacy & Security › Full Disk Access/)
  assert.match(hint, /`taskdesk use me@example\.com` again\.$/)
  assert.match(chrome.blockedHint(), /`taskdesk use <account>`/)
})

test('taskdesk chrome shows the blocked state and exits 0', { skip }, () => {
  makeChrome('uuid-a')
  fs.chmodSync(path.join(CHROME, 'Local State'), 0o000)
  try {
    const r = spawnSync(process.execPath, [BIN, 'chrome'], { encoding: 'utf8', env: { ...process.env } })
    assert.equal(r.status, 0, r.stderr)
    assert.match(r.stdout, /macOS blocks access to Chrome's data/)
    assert.doesNotMatch(r.stderr, /EACCES|EPERM/)
  } finally {
    fs.chmodSync(path.join(CHROME, 'Local State'), 0o600)
  }
})
