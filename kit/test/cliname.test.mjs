// The command's new name (lib/cliname.mjs): `dreamshift` is the command, `taskdesk` its old name that runs it, quiet
// until CLI_HINT_FROM, with one stderr line until CLI_COMPAT_UNTIL; `dreamshift` installed wherever `taskdesk` is.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { CLI_COMPAT_UNTIL, CLI_HINT_FROM, ensureCommandNames, shimHint, today } from '../lib/cliname.mjs'
import { COMPAT_UNTIL } from '../lib/migrate.mjs'

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ROOT = path.dirname(KIT)
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cliname-'))
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }))

test('the dates: at least three months, the hint only in the last two', () => {
  assert.equal(CLI_COMPAT_UNTIL, '2027-06-30')
  assert.equal(CLI_HINT_FROM, '2027-05-01')
  assert.equal(CLI_COMPAT_UNTIL, COMPAT_UNTIL, 'the same day as the older rename, one cleanup')
  // The shell scripts' copies of the date (YYYYMMDD) say the same day.
  for (const f of ['scripts/install.sh', 'scripts/install-server.sh', 'scripts/person-gateway.sh']) assert.match(read(f), new RegExp(CLI_COMPAT_UNTIL.replaceAll('-', '')), f)
})

test('today: TASKDESK_COMPAT_TODAY sets another day (both forms), else the real one in UTC', () => {
  assert.equal(today({ TASKDESK_COMPAT_TODAY: '20270501' }), '2027-05-01')
  assert.equal(today({ TASKDESK_COMPAT_TODAY: '2027-05-01' }), '2027-05-01')
  assert.equal(today({ TASKDESK_COMPAT_TODAY: 'soon' }, new Date('2026-12-17T23:30:00Z')), '2026-12-17')
  assert.equal(today({}, new Date('2026-12-17T23:30:00Z')), '2026-12-17')
})

test('shimHint: nothing before CLI_HINT_FROM, one line until CLI_COMPAT_UNTIL, then that it goes', () => {
  assert.equal(shimHint('2026-12-17'), '')
  assert.equal(shimHint('2027-04-30'), '')
  for (const day of ['2027-05-01', '2027-06-30']) {
    assert.match(shimHint(day), /^taskdesk: this command is called dreamshift now; taskdesk works until 2027-06-30\. .*dreamshift\.$/)
    assert.doesNotMatch(shimHint(day), /\n/)
  }
  assert.match(shimHint('2027-07-01'), /dreamshift now and taskdesk is going away/)
})

/** The kit's command under a name, on a day. */
const run = (name, args, day) =>
  spawnSync(process.execPath, [path.join(KIT, 'bin', name), ...args], {
    env: { ...process.env, HOME: tmp, TASKDESK_KIT_HOME: path.join(tmp, 'kit-home'), TASKDESK_KIT_SECRETS: 'file', TASKDESK_COMPAT_TODAY: day },
    encoding: 'utf8',
  })

test('taskdesk runs dreamshift: same output and exit code; quiet now, one stderr line from CLI_HINT_FROM, never on stdout', () => {
  for (const args of [['help'], ['no-such-command']]) {
    const now = run('dreamshift', args, '20261217')
    for (const day of ['20261217', '20270430']) {
      const old = run('taskdesk', args, day)
      assert.equal(old.status, now.status, `${args}: exit code`)
      assert.equal(old.stdout, now.stdout, `${args}: stdout`)
      assert.equal(old.stderr, now.stderr, `${args} on ${day}: nothing more on stderr`)
    }
    for (const day of ['20270501', '20270630', '20270701']) {
      const old = run('taskdesk', args, day)
      assert.equal(old.status, now.status, `${args}: exit code`)
      assert.equal(old.stdout, now.stdout, `${args} on ${day}: stdout untouched (scripts parse it)`)
      assert.equal(old.stderr, `${shimHint(today({ TASKDESK_COMPAT_TODAY: day }))}\n${now.stderr}`, `${args} on ${day}: the hint first, once`)
    }
  }
  // dreamshift itself never says it.
  assert.doesNotMatch(run('dreamshift', ['help'], '20270601').stderr, /called dreamshift/)
})

/** A kit of its own (bin/taskdesk and, unless old, bin/dreamshift) and a ~/.local/bin. */
function home(name, { old = false } = {}) {
  const root = path.join(tmp, name)
  const kitBin = path.join(root, 'kit', 'bin')
  const bin = path.join(root, '.local', 'bin')
  fs.mkdirSync(kitBin, { recursive: true })
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(kitBin, 'taskdesk'), '#!/bin/sh\n', { mode: 0o755 })
  if (!old) fs.writeFileSync(path.join(kitBin, 'dreamshift'), '#!/bin/sh\n', { mode: 0o755 })
  return { kitBin, bin, at: n => path.join(bin, n) }
}
const lstat = p => fs.lstatSync(p, { throwIfNoEntry: false })

test('ensureCommandNames: dreamshift next to our taskdesk link, to the same kit; quiet the second time', () => {
  const h = home('plain')
  fs.symlinkSync(path.join(h.kitBin, 'taskdesk'), h.at('taskdesk'))
  const done = ensureCommandNames({ bin: h.bin, day: '2026-12-17', env: {} })
  assert.equal(done.length, 1)
  assert.equal(fs.readlinkSync(h.at('dreamshift')), path.join(h.kitBin, 'dreamshift'))
  assert.deepEqual(ensureCommandNames({ bin: h.bin, day: '2026-12-17', env: {} }), [])
  assert.equal(fs.readlinkSync(h.at('taskdesk')), path.join(h.kitBin, 'taskdesk'), 'the old name stays until the date')
})

test("ensureCommandNames: never over a file of the person's, nothing for links that are not ours or an older kit", () => {
  const own = home('own')
  fs.symlinkSync(path.join(own.kitBin, 'taskdesk'), own.at('taskdesk'))
  fs.writeFileSync(own.at('dreamshift'), 'mine\n')
  assert.deepEqual(ensureCommandNames({ bin: own.bin, day: '2027-07-01', env: {} }).filter(l => /→/.test(l)), [])
  assert.equal(fs.readFileSync(own.at('dreamshift'), 'utf8'), 'mine\n')

  const other = home('other')
  fs.writeFileSync(path.join(other.kitBin, 'something'), '')
  fs.symlinkSync(path.join(other.kitBin, 'something'), other.at('taskdesk'))
  assert.deepEqual(ensureCommandNames({ bin: other.bin, day: '2027-07-01', env: {} }), [])
  assert.equal(lstat(other.at('dreamshift')), undefined)
  assert.ok(lstat(other.at('taskdesk')), 'not ours: stays after the date too')

  const file = home('file')
  fs.writeFileSync(file.at('taskdesk'), '#!/bin/sh\necho mine\n')
  assert.deepEqual(ensureCommandNames({ bin: file.bin, day: '2027-07-01', env: {} }), [])
  assert.equal(fs.readFileSync(file.at('taskdesk'), 'utf8'), '#!/bin/sh\necho mine\n')

  const older = home('older', { old: true })
  fs.symlinkSync(path.join(older.kitBin, 'taskdesk'), older.at('taskdesk'))
  assert.deepEqual(ensureCommandNames({ bin: older.bin, day: '2027-07-01', env: {} }), [])
  assert.ok(lstat(older.at('taskdesk')), 'a kit without dreamshift keeps its only command')

  const own2 = home('kithome')
  fs.symlinkSync(path.join(own2.kitBin, 'taskdesk'), own2.at('taskdesk'))
  assert.deepEqual(ensureCommandNames({ bin: own2.bin, day: '2026-12-17', env: { TASKDESK_KIT_HOME: '/x' } }), [], 'a config folder of its own (tests)')
})

test('ensureCommandNames: after CLI_COMPAT_UNTIL our taskdesk link goes, dreamshift stays', () => {
  const h = home('late')
  fs.symlinkSync(path.join(h.kitBin, 'taskdesk'), h.at('taskdesk'))
  assert.deepEqual(ensureCommandNames({ bin: h.bin, day: CLI_COMPAT_UNTIL, env: {} }).length, 1)
  assert.ok(lstat(h.at('taskdesk')), 'still there on the last day')
  const done = ensureCommandNames({ bin: h.bin, day: '2027-07-01', env: {} })
  assert.match(done.join('\n'), /taskdesk removed/)
  assert.equal(lstat(h.at('taskdesk')), undefined)
  assert.equal(fs.readlinkSync(h.at('dreamshift')), path.join(h.kitBin, 'dreamshift'))
})

test('ensureCommandNames: keep taskdesk when the existing dreamshift link is broken', ({ mock }) => {
  const h = home('broken-dreamshift')
  // Model the links without requiring Windows symlink privileges. The kit's own twin is a real file.
  mock.method(fs, 'lstatSync', () => ({ isSymbolicLink: () => true }))
  mock.method(fs, 'readlinkSync', p => path.join(h.kitBin, p === h.at('taskdesk') ? 'taskdesk' : 'missing'))
  const unlink = mock.method(fs, 'unlinkSync', () => {})
  assert.deepEqual(ensureCommandNames({ bin: h.bin, day: '2027-07-01', env: {} }), [])
  assert.equal(unlink.mock.callCount(), 0)
})

test('wherever taskdesk is installed or linked, dreamshift is too', () => {
  const install = read('scripts/install.sh')
  assert.match(install, /ln -sfn "\$ROOT\/kit\/bin\/dreamshift" "\$DS_LINK"/)
  assert.match(install, /ln -sfn "\$ROOT\/kit\/bin\/taskdesk" "\$TD_LINK"/)
  const server = read('scripts/install-server.sh')
  assert.match(server, /^CMD_BIN="\$\{TASKDESK_TEST_ROOT:-\}\/usr\/local\/bin"$/m)
  assert.match(server, /ln -sfn "\$KIT_DIR\/bin\/dreamshift" "\$CMD_BIN\/dreamshift"/)
  assert.match(server, /ln -sfn "\$KIT_DIR\/bin\/taskdesk" "\$CMD_BIN\/taskdesk"/)
  assert.match(read('scripts/person-gateway.sh'), /for n in dreamshift taskdesk; do/)
  assert.match(read('kit/lib/setup.mjs'), /\['dreamshift', BIN\]/)
  assert.match(read('electron/localservice.cjs'), /relink\('\.local\/bin\/dreamshift'\)/)
  assert.match(read('scripts/desktop-service.mjs'), /KIT_COMMANDS = \['dreamshift', 'taskdesk'\]/)
  // The service's own calls and units run the new name, so the hint never shows in Dreamshift's own logs.
  for (const f of ['deploy/taskdesk-gateway@.service', 'deploy/security-shim', 'deploy/taskdesk-as']) {
    assert.match(read(f), /\/opt\/taskdesk\/kit\/bin\/dreamshift/, f)
    assert.doesNotMatch(read(f), /\/opt\/taskdesk\/kit\/bin\/taskdesk\b/, f)
  }
})
