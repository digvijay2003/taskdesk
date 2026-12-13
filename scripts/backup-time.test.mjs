// backup_time (scripts/server/lib.sh): backup.sh sets the daily backup timer from BACKUP_TIME in backup.env, a file
// taskdesk-backup's shell reads. A quoted time or one without the leading zero is a time there too; a value systemd
// refuses (24:00) would leave the timer without a schedule, so it keeps 03:15 and says why.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const LIB = path.join(path.dirname(new URL(import.meta.url).pathname), 'server', 'lib.sh')

function backupTime(lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-backup-time-'))
  const file = path.join(dir, 'backup.env')
  if (lines !== null) fs.writeFileSync(file, lines.join('\n') + '\n')
  const r = spawnSync('bash', ['-c', `set -euo pipefail; . "${LIB}"; backup_time "$F"`], {
    env: { PATH: process.env.PATH, F: file },
    encoding: 'utf8',
  })
  assert.equal(r.status, 0, r.stderr)
  return { time: r.stdout.trim(), warning: r.stderr.trim(), file }
}

test('03:15 without a file or without BACKUP_TIME in it, and nothing to say', () => {
  assert.deepEqual([backupTime(null).time, backupTime(null).warning], ['03:15', ''])
  const r = backupTime(['RESTIC_REPOSITORY=s3:https://s3.example.com/taskdesk-backup', '# BACKUP_TIME=03:15'])
  assert.deepEqual([r.time, r.warning], ['03:15', ''])
})

test('a time is read the way the shell reads it: quoted or not, with or without the leading zero', () => {
  for (const [value, time] of [
    ['07:30', '07:30'],
    ["'07:30'", '07:30'],
    ['"07:30"', '07:30'],
    ['7:30', '07:30'],
    ['08:05', '08:05'],
    ['9:00', '09:00'],
    ['00:00', '00:00'],
    ['23:59', '23:59'],
  ]) {
    const r = backupTime([`BACKUP_TIME=${value}`])
    assert.deepEqual([r.time, r.warning], [time, ''], value)
  }
  assert.equal(backupTime(['BACKUP_TIME=01:00', 'BACKUP_TIME=22:45']).time, '22:45', 'the last line counts')
})

test('a value that is no time of day keeps 03:15 and says so, on stderr only', () => {
  for (const value of ['24:00', '29:00', '23:60', '7.30', '19:5', '07:30:00', 'nightly']) {
    const r = backupTime([`BACKUP_TIME=${value}`])
    assert.equal(r.time, '03:15', value)
    assert.ok(r.warning.includes(`BACKUP_TIME=${value} in ${r.file} is not a time of day`), `${value}: ${r.warning}`)
  }
})

test('the file is read, never run', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-backup-time-'))
  const mark = path.join(dir, 'ran')
  const r = backupTime([`BACKUP_TIME=$(touch ${mark})`])
  assert.equal(r.time, '03:15')
  assert.equal(fs.existsSync(mark), false)
})
