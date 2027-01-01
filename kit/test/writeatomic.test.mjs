// The one whole-file write (lib/writeatomic.cjs): a link is followed, the file's mode stays (also where modes cannot be
// set), a long name fits, a failure leaves the old content and no temp file, a rename Windows blocks for a moment is
// tried again, the temp files a killed write left are swept, and the desktop app carries the same file.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { renameOver, renameOverAsync, sweepTmp, tmpPid, writeFileAtomic, writeFileAtomicAsync } from '../lib/writeatomic.cjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const tmpDir = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-writeatomic-')))
const posix = { skip: process.platform === 'win32' && 'modes and links are POSIX' }

test('a link stays a link, its target (also one not there yet) gets the content; the mode stays, a given one wins', posix, () => {
  const dir = tmpDir()
  const real = path.join(dir, 'dotfiles', 'MEMORY.md')
  const link = path.join(dir, 'MEMORY.md')
  fs.mkdirSync(path.dirname(real))
  fs.symlinkSync(real, link) // dangling: the target comes with the first write
  writeFileAtomic(link, 'one\n', { mtimeMs: 1e12 })
  assert.ok(fs.lstatSync(link).isSymbolicLink())
  assert.equal(fs.readFileSync(real, 'utf8'), 'one\n')
  assert.equal(fs.statSync(real).mtimeMs, 1e12)
  fs.chmodSync(real, 0o640)
  writeFileAtomic(link, Buffer.from('two\n'))
  assert.equal(fs.readFileSync(real, 'utf8'), 'two\n')
  assert.equal(fs.statSync(real).mode & 0o777, 0o640, 'a rewrite keeps the mode')
  writeFileAtomic(real, 'key', { mode: 0o600, dirMode: 0o700 })
  assert.equal(fs.statSync(real).mode & 0o777, 0o600)
  const fresh = path.join(dir, 'new', 'deep', 'token')
  writeFileAtomic(fresh, 'x', { mode: 0o600, dirMode: 0o700 })
  assert.equal(fs.statSync(fresh).mode & 0o777, 0o600)
  assert.equal(fs.statSync(path.dirname(fresh)).mode & 0o777, 0o700)
  assert.deepEqual(fs.readdirSync(path.dirname(real)), ['MEMORY.md'], 'no temp file beside it')
})

test('a write that fails leaves the old content and no temp file', () => {
  const dir = tmpDir()
  const file = path.join(dir, 'state.json')
  writeFileAtomic(file, '{"ok":true}')
  assert.throws(() => writeFileAtomic(file, { not: 'data' }), TypeError) // fails mid-write
  assert.equal(fs.readFileSync(file, 'utf8'), '{"ok":true}')
  const taken = path.join(dir, 'taken')
  fs.mkdirSync(path.join(taken, 'inside'), { recursive: true }) // a folder that is not empty: the rename fails
  assert.throws(() => writeFileAtomic(taken, 'x'))
  assert.deepEqual(fs.readdirSync(dir).sort(), ['state.json', 'taken'])
})

test('async: parallel writes never share a temp file, the last one wins, a failure leaves nothing', async () => {
  const dir = tmpDir()
  const file = path.join(dir, 'b.txt')
  await Promise.all(['1', '2', '3'].map(t => writeFileAtomicAsync(file, t)))
  assert.match(fs.readFileSync(file, 'utf8'), /^[123]$/)
  await writeFileAtomicAsync(file, 'last')
  assert.equal(fs.readFileSync(file, 'utf8'), 'last')
  fs.mkdirSync(path.join(dir, 'taken', 'inside'), { recursive: true })
  await assert.rejects(writeFileAtomicAsync(path.join(dir, 'taken'), 'x'))
  assert.deepEqual(fs.readdirSync(dir).sort(), ['b.txt', 'taken'])
})

test('a name near the system limit fits: the temp name takes only the start of it', () => {
  const dir = tmpDir()
  const file = path.join(dir, `${'ä'.repeat(120)}.md`) // 243 bytes
  writeFileAtomic(file, 'long')
  assert.equal(fs.readFileSync(file, 'utf8'), 'long')
  assert.deepEqual(fs.readdirSync(dir), [path.basename(file)])
})

test('a file system without modes: a mode only kept is skipped, a mode asked for still fails the write', posix, t => {
  const dir = tmpDir()
  const file = path.join(dir, 'hooks.json')
  fs.writeFileSync(file, 'old')
  fs.chmodSync(file, 0o640)
  t.mock.method(fs, 'fchmodSync', () => {
    throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })
  })
  writeFileAtomic(file, 'kept')
  assert.equal(fs.readFileSync(file, 'utf8'), 'kept')
  assert.throws(() => writeFileAtomic(file, 'asked', { mode: 0o644 }), { code: 'EPERM' })
  assert.equal(fs.readFileSync(file, 'utf8'), 'kept')
  assert.deepEqual(fs.readdirSync(dir), ['hooks.json'])
})

test('Windows: a rename a scanner blocks is tried again (3 tries), elsewhere it fails at once', async () => {
  const busy = n => {
    let calls = 0
    const rename = () => {
      calls++
      if (calls <= n) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
    }
    return { rename, calls: () => calls }
  }
  let r = busy(2)
  renameOver('a', 'b', { platform: 'win32', rename: r.rename })
  assert.equal(r.calls(), 3)
  r = busy(5)
  assert.throws(() => renameOver('a', 'b', { platform: 'win32', rename: r.rename }), { code: 'EBUSY' })
  assert.equal(r.calls(), 3)
  r = busy(1)
  assert.throws(() => renameOver('a', 'b', { platform: 'linux', rename: r.rename }), { code: 'EBUSY' })
  assert.equal(r.calls(), 1)
  r = busy(2)
  await renameOverAsync('a', 'b', { platform: 'win32', rename: async (...a) => r.rename(...a) })
  assert.equal(r.calls(), 3)
})

/** The temp name a real write uses: its rename is made to fail once, which leaves nothing behind but the name. */
function realTmpName(dir) {
  let seen = null
  const rename = fs.renameSync
  fs.renameSync = from => {
    seen = path.basename(from)
    throw Object.assign(new Error('stopped'), { code: 'EIO' })
  }
  try {
    assert.throws(() => writeFileAtomic(path.join(dir, 'state.v2.json'), 'x'))
  } finally {
    fs.renameSync = rename
  }
  return seen
}

test('the temp name of a write gives its pid back; no other name does', () => {
  const name = realTmpName(tmpDir())
  assert.equal(tmpPid(name), process.pid)
  assert.equal(tmpPid('.a.b.json.42.0123456789ab.tmp'), 42)
  for (const other of ['state.json', '.state.json', '.status.json.Ab12Cd', '.x.42.0123456789a.tmp', '.x.42.0123456789AB.tmp', '.x.42.0123456789ab.tmp.bak', 'x.42.0123456789ab.tmp', '.x.0.0123456789ab.tmp', '..42.0123456789ab.tmp']) {
    assert.equal(tmpPid(other), null, other)
  }
})

test('the sweep removes old temp files of writers that are gone, keeps young ones, live writers, links and other files', posix, () => {
  const dir = tmpDir()
  const later = Date.now() + 2 * 60 * 60_000
  const make = (rel, pid) => {
    const p = path.join(dir, rel, `.state.json.${pid}.0123456789ab.tmp`)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, '{')
    return p
  }
  const dead = make('', 5_000_001)
  const deep = make('a/b', 5_000_002)
  const live = make('', 5_000_003)
  const outside = make('../' + path.basename(dir) + '-elsewhere', 5_000_004)
  fs.writeFileSync(path.join(dir, 'state.json'), '{}')
  fs.symlinkSync(path.dirname(outside), path.join(dir, 'linked')) // a folder link: never entered
  fs.symlinkSync(path.join(dir, 'state.json'), path.join(dir, '.x.5000005.0123456789ab.tmp')) // a link with the name
  fs.mkdirSync(path.join(dir, 'node_modules'))
  const skipped = make('node_modules', 5_000_006)

  // A write gives its temp file an old time of its own: still young by its change time, so kept.
  fs.utimesSync(dead, new Date(1e12), new Date(1e12))
  assert.deepEqual(sweepTmp(dir, { alive: () => false }), [])

  assert.deepEqual(sweepTmp(dir, { now: later, depth: 0, alive: pid => pid === 5_000_003 }), [dead])
  assert.deepEqual(sweepTmp(path.join(dir, 'a'), { now: later, entries: 1, alive: () => false }), [], 'the count bound stops the walk')
  assert.deepEqual(sweepTmp(dir, { now: later, alive: pid => pid === 5_000_003 }), [deep])
  assert.ok(fs.existsSync(live) && fs.existsSync(outside) && fs.existsSync(skipped))
  assert.ok(fs.lstatSync(path.join(dir, '.x.5000005.0123456789ab.tmp')).isSymbolicLink())
  assert.equal(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'), '{}')

  // The default pid check: this process runs, a pid far above the system's limit does not.
  const own = make('', process.pid)
  assert.deepEqual(sweepTmp(dir, { now: later }).sort(), [live].sort())
  assert.ok(fs.existsSync(own))
  assert.deepEqual(sweepTmp(path.join(dir, 'missing')), [], 'a folder that is not there')
})

test('the desktop app carries the same file, byte for byte', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, 'electron', 'writeatomic.cjs'), 'utf8'), fs.readFileSync(path.join(ROOT, 'kit', 'lib', 'writeatomic.cjs'), 'utf8'))
})
